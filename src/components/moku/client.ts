export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init });
  const payload =
    response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      typeof payload?.error === "string"
        ? payload.error
        : (payload?.error?.message ?? payload?.message);
    throw new ApiError(
      typeof message === "string"
        ? message
        : "Something went wrong. Please try again.",
      response.status,
      typeof payload?.error?.code === "string" ? payload.error.code : undefined,
    );
  }
  return payload as T;
}

export function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function errorText(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

export function studyDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return minutes === 0 && seconds > 0 ? "<1m" : `${minutes}m`;
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

export function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function imageError(file: File): string | undefined {
  if (
    !file.size ||
    !["image/jpeg", "image/png", "image/webp"].includes(file.type)
  ) {
    return "Choose a JPEG, PNG, or WebP photo.";
  }
  if (file.size > 3_000_000) return "Choose a photo smaller than 3 MB.";
}
