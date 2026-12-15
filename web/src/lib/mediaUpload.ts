export async function uploadMediaFile(file: File, timeoutMs = 60000): Promise<string> {
  const fd = new FormData();
  fd.append("file", file);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("/api/media/upload", {
      method: "POST",
      credentials: "include",
      body: fd,
      signal: controller.signal,
    });
    if (!res.ok) {
      let message = "파일 업로드에 실패했습니다.";
      try {
        const data = await res.json();
        if (typeof data?.detail === "string") message = data.detail;
      } catch {}
      throw new Error(message);
    }
    const data = await res.json();
    if (!data?.url) throw new Error("파일 업로드 응답이 올바르지 않습니다.");
    return data.url as string;
  } finally {
    clearTimeout(timeout);
  }
}
