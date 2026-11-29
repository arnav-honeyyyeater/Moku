import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotesRow } from "@/components/moku/notes-row";
import type { Note } from "@/components/moku/types";
import { makeProfile, USER_ID } from "./helpers";

const viewerProfile = makeProfile({ id: USER_ID, username: "viewer", displayName: "Viewer" });

vi.mock("@/components/moku/app-shell", () => ({
  useAppProfile: () => viewerProfile,
}));

function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: USER_ID,
    author: viewerProfile,
    text: "Studying OS",
    todaySeconds: 0,
    hasNote: true,
    createdAt: "2026-11-28T06:00:00.000Z",
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  };
}

describe("NotesRow state sync on save and remove", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("updates and removes the note immediately when PUT/DELETE settle before background reload", async () => {
    let getCount = 0;
    let resolveDelayedReload: ((res: Response) => void) | undefined;

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/notes" && (!init?.method || init.method === "GET")) {
        getCount += 1;
        if (getCount === 1) {
          return Promise.resolve(new Response(JSON.stringify({ items: [] }), { status: 200 }));
        }
        if (getCount === 2) {
          return Promise.resolve(
            new Response(JSON.stringify({ items: [makeNote({ text: "Updated note", todaySeconds: 1500 })] }), {
              status: 200,
            }),
          );
        }
        return new Promise<Response>((resolve) => {
          resolveDelayedReload = resolve;
        });
      }
      if (url === "/api/notes" && init?.method === "PUT") {
        return Promise.resolve(
          new Response(JSON.stringify({ note: makeNote({ text: "Updated note", todaySeconds: 1500 }) }), {
            status: 200,
          }),
        );
      }
      if (url === "/api/notes" && init?.method === "DELETE") {
        return Promise.resolve(new Response(JSON.stringify({ deleted: true }), { status: 200 }));
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
    });

    render(<NotesRow />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Add note/ })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Add note/ }));
    fireEvent.change(screen.getByLabelText("Your note"), { target: { value: "Updated note" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    await screen.findByText("Note saved.");
    expect(screen.getByText("Updated note")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Edit note/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove note" }));

    // Even before the background GET /api/notes reload resolves, the note text is gone
    // while today's study duration remains visible.
    await screen.findByText("Note removed.");
    expect(screen.queryByText("Updated note")).toBeNull();
    expect(screen.getByText(/25m today/)).toBeInTheDocument();

    await act(async () => {
      resolveDelayedReload?.(
        new Response(JSON.stringify({ items: [makeNote({ text: null, hasNote: false, todaySeconds: 1500 })] }), {
          status: 200,
        }),
      );
    });
  });
});
