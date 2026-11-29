export class CleanupRegistry {
  constructor() {
    this.tasks = [];
  }

  register(label, fn) {
    this.tasks.push({ label, fn });
  }

  async optIntoPublicFocus(client, judgeKey) {
    const path = "/api/library/presence";
    const previous = await client.apiAs(judgeKey, path);
    if (previous.status !== 200) throw new Error("Could not read the synthetic student's presence preferences.");
    this.register("restore living status preferences", async () => {
      const restored = await client.apiAs(judgeKey, path, { method: "POST", jsonBody: previous.data });
      if (restored.status !== 200) throw new Error(`Could not restore test preferences (${restored.status}).`);
    });
    const saved = await client.apiAs(judgeKey, path, { method: "POST", jsonBody: {
      audience: "campus", shareSubject: true, shareTimer: true, subject: null, kind: null,
    } });
    if (saved.status !== 200) throw new Error("Could not opt the synthetic student into shared presence.");
  }

  trackPost(client, judgeKey, postId) {
    if (!postId) return;
    this.register(`delete post ${postId}`, async () => {
      const res = await client.apiAs(judgeKey, `/api/feed/${encodeURIComponent(postId)}`, { method: "DELETE" });
      if (![200, 404].includes(res.status)) {
        throw new Error(`Cleanup DELETE post ${postId} returned ${res.status}`);
      }
    });
  }

  trackComment(client, judgeKey, postId, commentId) {
    if (!postId || !commentId) return;
    this.register(`delete comment ${commentId}`, async () => {
      const res = await client.apiAs(
        judgeKey,
        `/api/feed/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
        { method: "DELETE" },
      );
      if (![200, 404].includes(res.status)) {
        throw new Error(`Cleanup DELETE comment ${commentId} returned ${res.status}`);
      }
    });
  }

  trackHeart(client, judgeKey, postId) {
    if (!postId) return;
    this.register(`unheart ${postId}`, async () => {
      const res = await client.apiAs(judgeKey, `/api/feed/${encodeURIComponent(postId)}/heart`, { method: "DELETE" });
      if (![200, 404].includes(res.status)) {
        throw new Error(`Cleanup DELETE heart ${postId} returned ${res.status}`);
      }
    });
  }

  trackNote(client, judgeKey, previousNote = null) {
    this.register(`restore/delete note for ${judgeKey}`, async () => {
      if (previousNote && previousNote.hasNote) {
        const res = await client.apiAs(judgeKey, "/api/notes", {
          method: "PUT",
          jsonBody: { text: previousNote.text ?? null },
        });
        if (res.status !== 200) throw new Error(`Cleanup restore note returned ${res.status}`);
      } else {
        const res = await client.apiAs(judgeKey, "/api/notes", { method: "DELETE" });
        if (res.status !== 200) throw new Error(`Cleanup DELETE note returned ${res.status}`);
      }
    });
  }

  trackAvatar(client, judgeKey, hadAvatarBefore = false) {
    if (hadAvatarBefore) return;
    this.register(`remove test avatar for ${judgeKey}`, async () => {
      const res = await client.apiAs(judgeKey, "/api/profile/avatar", { method: "DELETE" });
      const isProfileRequired = res.status === 403 && res.data?.error?.code === "PROFILE_REQUIRED";
      if (![200, 404].includes(res.status) && !isProfileRequired) {
        throw new Error(`Cleanup DELETE avatar returned ${res.status} (${res.data?.error?.code || "unknown"})`);
      }
    });
  }

  trackProfileSnapshot(client, judgeKey, snapshot) {
    if (!snapshot) return;
    this.register(`restore profile snapshot for ${judgeKey}`, async () => {
      const res = await client.apiAs(judgeKey, "/api/profile", {
        method: "PATCH",
        jsonBody: {
          displayName: snapshot.displayName,
          username: snapshot.username,
          bio: snapshot.bio ?? "",
          studyTags: snapshot.studyTags ?? [],
        },
      });
      if (res.status !== 200) {
        throw new Error(`Cleanup restore profile for ${judgeKey} returned ${res.status}`);
      }
    });
  }

  trackActiveStudySession(client, judgeKey) {
    this.register(`end active study session for ${judgeKey}`, async () => {
      const stateRes = await client.apiAs(judgeKey, "/api/study", { method: "GET" });
      if (stateRes.status === 403 && stateRes.data?.error?.code === "PROFILE_REQUIRED") return;
      if (stateRes.status !== 200) {
        throw new Error(`Cleanup GET /api/study for ${judgeKey} returned ${stateRes.status}`);
      }
      let session = stateRes.data?.session;
      if (!session) return;
      let endRes = await client.apiAs(judgeKey, "/api/study", {
        method: "POST",
        jsonBody: {
          action: "end",
          sessionId: session.id,
          revision: session.revision,
        },
      });
      if (endRes.status === 409 && endRes.data?.error?.code === "TIMER_CHANGED") {
        if (!endRes.data?.session) return;
        session = endRes.data.session;
        endRes = await client.apiAs(judgeKey, "/api/study", {
          method: "POST",
          jsonBody: {
            action: "end",
            sessionId: session.id,
            revision: session.revision,
          },
        });
      }
      if (endRes.status !== 200) {
        throw new Error(`Cleanup end study session returned ${endRes.status}`);
      }
    });
  }

  trackSyntheticSession(dbHelper, sessionId) {
    if (!dbHelper?.isAvailable() || !sessionId) return;
    this.register(`delete synthetic study_session ${sessionId}`, async () => {
      await dbHelper.deleteStudySessionById(sessionId);
    });
  }

  trackSyntheticPost(dbHelper, postId) {
    if (!dbHelper?.isAvailable() || !postId) return;
    this.register(`delete synthetic post ${postId}`, async () => {
      await dbHelper.deletePostById(postId);
    });
  }

  async runAll() {
    const errors = [];
    while (this.tasks.length > 0) {
      const task = this.tasks.pop();
      try {
        await task.fn();
      } catch (error) {
        errors.push(`${task.label}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return errors;
  }
}

export async function trackTodayStudyCard(ctx, cleanup, judgeKey, istDate) {
  const judge = await ctx.client.ensureJudge(judgeKey);
  let existingCard = null;
  if (ctx.dbHelper.isAvailable()) {
    existingCard = await ctx.dbHelper.getStudyCardForDay(judge.userId, istDate);
  } else {
    const feedRes = await ctx.client.apiAs(judgeKey, "/api/feed?limit=50");
    if (feedRes.status === 200 && Array.isArray(feedRes.data?.items)) {
      existingCard = feedRes.data.items.find(
        (item) => item.kind === "study_card" && item.author?.id === judge.userId && item.istDate === istDate,
      ) ?? null;
    }
  }

  if (!existingCard) {
    cleanup.register(`delete test today study card for ${judgeKey}`, async () => {
      if (ctx.dbHelper.isAvailable()) {
        const card = await ctx.dbHelper.getStudyCardForDay(judge.userId, istDate);
        if (card?.id) await ctx.dbHelper.deletePostById(card.id);
        return;
      }
      const feedRes = await ctx.client.apiAs(judgeKey, "/api/feed?limit=50");
      const cardId = feedRes.status === 200 && Array.isArray(feedRes.data?.items)
        ? feedRes.data.items.find(
          (item) => item.kind === "study_card" && item.author?.id === judge.userId && item.istDate === istDate,
        )?.id
        : undefined;
      if (cardId) {
        const delRes = await ctx.client.apiAs(judgeKey, `/api/feed/${encodeURIComponent(cardId)}`, { method: "DELETE" });
        if (![200, 404].includes(delRes.status)) {
          throw new Error(`Cleanup DELETE study_card ${cardId} returned ${delRes.status}`);
        }
      }
    });
    return null;
  }

  if (ctx.dbHelper.isAvailable()) {
    cleanup.register(`restore today study card ${existingCard.id} for ${judgeKey}`, async () => {
      await ctx.dbHelper.restoreStudyCard(existingCard.id, {
        studySeconds: existingCard.study_seconds,
        studySessionCount: existingCard.study_session_count,
        studyLabel: existingCard.study_label ?? null,
      });
    });
  } else {
    const origLabel = existingCard.studyLabel ?? null;
    cleanup.register(`restore today study card label ${existingCard.id} for ${judgeKey}`, async () => {
      const res = await ctx.client.apiAs(judgeKey, "/api/study/card", {
        method: "POST",
        jsonBody: { label: origLabel ?? "" },
      });
      if (res.status !== 200) {
        throw new Error(`Cleanup restore study_card label returned ${res.status}`);
      }
    });
  }
  return existingCard;
}
