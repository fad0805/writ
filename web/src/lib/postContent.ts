import { PostData } from "@/lib/api";
import { CustomEmoji, renderCustomEmojisWithOverrides } from "@/lib/emojis";

export function formatRelative(iso: string, now: number = Date.now()): string {
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  if (abs < 60000) return `${Math.floor(abs / 1000)}초`;
  if (abs < 3600000) return `${Math.floor(abs / 60000)}분 ${Math.floor((abs % 60000) / 1000)}초`;
  if (abs < 86400000) return `${Math.floor(abs / 3600000)}시간`;
  return `${Math.floor(abs / 86400000)}일`;
}

export function rewriteLinks(text: string): string {
  const protectedTags: string[] = [];
  // 코드 블록/인라인 코드 안의 #해시태그와 URL은 링크로 만들지 않는다.
  text = text.replace(/<(a|plain|code|pre)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => {
    protectedTags.push(m);
    return `\x00LINK_${protectedTags.length - 1}\x00`;
  });

  text = text.replace(
    /(^|>|\s)#([\p{L}\p{N}_]+)/gu,
    (_m, before, tag) => {
      return `${before}<a href="/tags/${encodeURIComponent(tag)}" class="hashtag-link">#${tag}</a>`;
    }
  );

  text = text.replace(
    /(^|>| |\s)(https?:\/\/[^\s<>"')\]]+)/g,
    (_m: string, before: string, url: string) => {
      const isLocal = typeof window !== "undefined" && url.startsWith(window.location.origin);
      const targetUrl = isLocal ? url.replace(window.location.origin, "") : url;
      let display = url.replace(/^https?:\/\//, "");
      if (display.length > 40) display = display.slice(0, 37) + "...";
      return `${before}<a href="${targetUrl}"${isLocal ? "" : ' target="_blank" rel="noopener noreferrer"'}>${display}</a>`;
    }
  );

  text = text.replace(/\x00LINK_(\d+)\x00/g, (_, i) => protectedTags[parseInt(i)]);
  return text;
}

export function buildPostContentHtml(post: PostData, emojiList: CustomEmoji[], postEmojis?: CustomEmoji[]): string {
  let html = post.content || "";

  // getRenderData()가 내부에서 중복/유효성 검사를 하므로 여기서 배열을 다시
  // 복제하지 않는다. 배열 identity가 유지되어 정규식 캐시도 재사용된다.

  // 앱에서만 인용 URL을 보여주기 위해 본문에서 인용 링크/마크업 제거하지 않음

  // 본문에서 series, episode 접두사 라인을 앞뒤 공백/줄바꿈 포함하여 완전히 삭제
  html = html.replace(/(?:<br\s*\/?>|\n|^)\s*(?:series|episode):\s*(?:<a[^>]*>.*?<\/a>|https?:\/\/[^\s<>]+)\s*(?:<br\s*\/?>|\n|$)/gi, '\n');

  if (/<\/?[a-zA-Z]+[\s\/>]/.test(html) || /&[a-z]+;/.test(html)) {
    html = html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  } else {
    html = html.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  const codeBlocks: string[] = [];
  html = html.replace(/```(\w*)\r?\n([\s\S]*?)```/g, (_m, _lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${code.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+$/, '')}</code></pre>`);
    return `\x00CODEBLOCK_${idx}\x00`;
  });
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  html = html.replace(/`(.+?)`/g, '<code>$1</code>');
  // 원격 HTML에서 블록/목록 태그 주변의 줄바꿈은 서식용 공백이므로
  // <br>로 바꾸지 않는다. (예: </li>\n<li>, </p>\n<p>)
  const blockTag = "ol|ul|li|blockquote|pre|h[1-6]|details|figure|figcaption|hr|div|p|br";
  html = html.replace(new RegExp(`\\n+(?=\\s*</?(?:${blockTag})\\b)`, "gi"), "");
  html = html.replace(new RegExp(`(</?(?:${blockTag})\\b[^>]*>)\\n+`, "gi"), "$1");
  html = html.replace(/\n/g, '<br>');
  codeBlocks.forEach((block, i) => {
    html = html.replace(`\x00CODEBLOCK_${i}\x00`, block);
  });
  html = renderCustomEmojisWithOverrides(html, emojiList, postEmojis);
  html = rewriteLinks(html);
  return html;
}
