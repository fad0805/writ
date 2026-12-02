import functools
import html
import re
from urllib.parse import quote, unquote, urlparse

import nh3
from bs4 import BeautifulSoup, NavigableString

from app.config.settings import BASE_URL
from app.models import Post


def process_post_content(sanitized_content: str, post: dict | Post | None) -> str:
    if not sanitized_content:
        return ""

    # 1. 로컬 포스트인지 리모트 포스트인지 판별
    is_remote = False
    if isinstance(post, dict):
        if post.get("id") or post.get("attributedTo"):
            is_remote = True
    elif post is not None:
        # Post ORM 객체: author의 is_remote로 판별 (Post 모델에는 is_remote 없음)
        if hasattr(post, "author") and post.author:
            is_remote = bool(post.author.is_remote)
        elif hasattr(post, "is_remote"):
            is_remote = post.is_remote

    if is_remote:
        post_data = post if isinstance(post, dict) else {"object": post}
        return process_remote_post(sanitized_content, post_data)
    return process_local_post(sanitized_content)


def extract_mentions(post_content: str, post: dict | Post | None) -> list[dict]:
    # 1. 리모트/로컬 판별 (기존 로직 재사용)
    is_remote = False
    if isinstance(post, dict):
        is_remote = bool(post.get("id") or post.get("attributedTo"))
    elif post is not None:
        # Post ORM 객체: author의 is_remote로 판별 (Post 모델에는 is_remote 없음)
        if hasattr(post, "author") and post.author:
            is_remote = bool(post.author.is_remote)
        elif hasattr(post, "is_remote"):
            is_remote = post.is_remote
    # 2. 판별된 타입에 따라 빠른 경로 선택
    if is_remote:
        return extract_mentions_from_remote(post if isinstance(post, dict) else {"object": post})
    return extract_mentions_from_local_html(post_content)


def _is_non_mention_context(node) -> bool:
    """<plain>, .plain, <code>, <pre> 안의 @username은 멘션이 아니다."""
    return bool(node.find_parent(
        lambda tag: tag.name in ("plain", "code", "pre")
        or "plain" in (tag.get("class") or [])
    ))


def _split_handle(value: str) -> tuple[str, str]:
    """'@user' / '@user@domain'을 (user, domain)으로 분리한다."""
    v = (value or "").strip().lstrip("@").lower()
    if not v:
        return "", ""
    if "@" in v:
        user, domain = v.split("@", 1)
        # 포트가 붙은 도메인은 호스트 비교를 위해 정규화한다.
        if ":" in domain:
            domain = (urlparse(f"//{domain}").hostname or domain).lower()
        return user, domain
    return v, ""


def _href_identity(href: str) -> tuple[str, str]:
    """AP/웹 액터 URL에서 (hostname, path의 username)을 뽑는다."""
    if not href or not href.lower().startswith(("http://", "https://")):
        return "", ""
    parsed = urlparse(href)
    host = (parsed.hostname or "").lower()
    m = re.match(r"^/(?:@|users/)([^/]+)", parsed.path or "", re.IGNORECASE)
    path_user = ""
    if m:
        path_user = unquote(m.group(1)).lstrip("@").split("@")[0].lower()
    return host, path_user


def _match_mention(text: str, href: str, names: list[str]) -> str | None:
    """본문 링크에 해당하는 Mention name을 고른다.

    같은 username을 쓰는 유저가 여러 도메인에 있으면 username만으로 매칭할 때
    첫 번째 Mention 태그가 잘못 선택된다(예: DM 수신인 두 명 중 엉뚱한 도메인).
    전체 핸들이 있으면 정확히 일치하는 것을, 짧은 핸들이면 href 호스트와
    도메인이 일치하는 것을 우선한다.
    """
    text_user, text_domain = _split_handle(text)
    if not text_user:
        return None
    href_host, _href_user = _href_identity(href)

    # 1) 본문에 전체 핸들이 있으면 해당 도메인의 Mention만 사용한다.
    if text_domain:
        for name in names:
            user, domain = _split_handle(name)
            if user == text_user and domain == text_domain:
                return name
        # name에 도메인이 생략된 경우에만 href 호스트로 보완한다.
        for name in names:
            user, domain = _split_handle(name)
            if user == text_user and not domain and href_host == text_domain:
                return name
        return None

    # 2) 짧은 핸들(@user)이면 href 호스트와 도메인이 같은 Mention을 우선.
    if href_host:
        for name in names:
            user, domain = _split_handle(name)
            if user == text_user and domain == href_host:
                return name

    # 3) 도메인이 없는 Mention name.
    for name in names:
        user, domain = _split_handle(name)
        if user == text_user and not domain:
            return name

    # 4) 같은 username Mention이 하나뿐일 때만 마지막 폴백.
    same_user = [name for name in names if _split_handle(name)[0] == text_user]
    if len(same_user) == 1:
        return same_user[0]
    return None


def extract_mentions_from_local_html(text: str) -> list[dict]:
    """로컬 본문의 텍스트 노드에서만 멘션을 추출한다.

    속성(href 등)이나 plain/code 영역의 @문자열은 멘션으로 취급하지 않는다.
    """
    if not text:
        return []
    soup = BeautifulSoup(text, "html.parser")
    mentions: list[dict] = []
    seen: set[str] = set()
    for node in soup.find_all(string=True):
        if _is_non_mention_context(node):
            continue
        raw = re.sub(r"```[\s\S]*?```", " ", str(node))
        raw = re.sub(r"`[^`\n]*`", " ", raw)
        for mention in extract_mentions_from_local(raw):
            handle = mention["handle"]
            if handle not in seen:
                mentions.append(mention)
                seen.add(handle)
    return mentions


def _sanitize_html(html: str) -> str:
    """Strip dangerous HTML tags/attributes, keep only safe ones."""
    if not html:
        return ""
    html = html.replace("\x00", "")
    # ActivityPub(마스토돈, 미스키 등)에서 흔히 사용하는 안전한 태그 목록
    allowed_tags = {
        "a", "p", "del", "br", "span", "b", "i", "strong", "em",
        "ul", "ol", "li", "blockquote", "code", "pre", "img", "plain"
    }
    # 각 태그별로 허용할 속성 (XSS 방지를 위해 href는 https/http만 허용)
    allowed_attributes = {
        "a": {"href", "target", "class"},
        "span": {"class", "lang"},
        "img": {"src", "alt", "title", "class", "width", "height", "style", "draggable"},
    }
    # 스크립트, 스타일, 온클릭 이벤트 등을 전부 날려버리고 안전한 HTML만 반환
    return nh3.clean(
        html,
        tags=allowed_tags,
        attributes=allowed_attributes,
        link_rel="noopener noreferrer" # 링크 추가 시 보안 속성 강제
    )


def _finalize_html(soup):
    for tag in list(soup.find_all(["p", "div"])):
        tag.insert_before("\n")
        tag.insert_after("\n")

_SERIALIZE_ALLOWED_ATTRS = {
    "a": {"href", "target", "class", "rel"},
    "img": {"src", "alt", "title", "class", "width", "height", "style", "draggable"},
    "span": {"class", "lang"},
}


def _serialize_html(soup):
    def _to_html(node):
        if isinstance(node, NavigableString):
            return node.output_ready()
        if node.name in _SERIALIZE_ALLOWED_ATTRS:
            attrs_list = []
            for k, v in node.attrs.items():
                if k not in _SERIALIZE_ALLOWED_ATTRS[node.name]:
                    continue
                val = " ".join(v) if isinstance(v, list) else v
                val = html.escape(str(val), quote=True)
                if node.name == "a" and k == "href" and "/explore?q=" in val:
                    try:
                        _, query = val.split("/explore?q=", 1)
                        val = f"/explore?q={quote(unquote(query))}"
                    except Exception:
                        pass
                attrs_list.append(f'{k}="{val}"')
            attrs_str = f" {' '.join(attrs_list)}" if attrs_list else ""
            if node.name == "a" or node.name == "span":
                children_str = "".join(_to_html(c) for c in list(node.children))
                return f"<{node.name}{attrs_str}>{children_str}</{node.name}>"
            return f"<img{attrs_str}>"
        if node.name == "br":
            return "<br>"
        if node.name in ("blockquote", "strong", "em", "b", "i", "code", "pre", "del", "span", "plain"):
            children_str = "".join(_to_html(c) for c in list(node.children))
            return f"<{node.name}>{children_str}</{node.name}>"
        if node.name in ("ul", "ol"):
            children_str = "".join(_to_html(c) for c in list(node.children))
            return f"<{node.name}>{children_str}</{node.name}>"
        if node.name == "li":
            children_str = "".join(_to_html(c) for c in list(node.children))
            return f"<li>{children_str}</li>\n"
        return "".join(_to_html(c) for c in list(node.children))

    result = "".join(_to_html(c) for c in list(soup.contents))
    return re.sub(r'\n{3,}', '\n\n', result).strip()


_MENTION_NAME_RE = re.compile(r'^@?[A-Za-z0-9_.-]+(@[A-Za-z0-9_.:-]+)?$')


def process_remote_post(sanitized_content: str, post: dict) -> str:
    # 1. 메타데이터 추출
    obj_data = post.get("object", post) if isinstance(post.get("object"), dict) else post
    raw_tags = obj_data.get("tag", []) or []
    mentioned_user_ids = []
    for t in raw_tags:
        if isinstance(t, dict) and t.get("type") == "Mention" and t.get("name"):
            name = (t.get("name") or "").strip()
            # 원격 Mention name이 속성 탈출 문자를 포함하면 거부한다 (저장형 XSS 방지)
            if _MENTION_NAME_RE.match(name):
                mentioned_user_ids.append(name)

    soup = BeautifulSoup(sanitized_content, "html.parser")

    # 2. 기존 <a> 태그 리모델링
    for a_tag in soup.find_all("a"):
        text = a_tag.get_text().strip()
        raw_href = str(a_tag.get("href", "") or "").strip()

        # 멘션 매칭: username이 같아도 도메인/href가 일치하는 Mention을 고른다.
        matched_uid = _match_mention(text, raw_href, mentioned_user_ids)

        if matched_uid:
            # name 필드에 도메인이 없을 경우 href URL에서 추출
            # (Mastodon 등 같은 인스턴스 사용자 Mention 시 name이 @user 형태로 옴)
            if '@' not in matched_uid.lstrip('@') and raw_href.startswith('http'):
                _rm_match = re.match(r'https?://([^/]+)/(?:@|users/)([A-Za-z0-9_.-]+)', raw_href, re.IGNORECASE)
                if _rm_match:
                    _domain = _rm_match.group(1).lower()
                    _uname = _rm_match.group(2)
                    if _domain != urlparse(BASE_URL).hostname:
                        matched_uid = f"@{_uname}@{_domain}"
            # BASE_URL 도메인이 포함된 matched_uid는 로컬 형식으로 변환
            _hostname = urlparse(BASE_URL).hostname
            _mparts = matched_uid.lstrip('@').split('@', 1)
            if len(_mparts) == 2 and _mparts[1] == _hostname:
                matched_uid = f"@{_mparts[0]}"
            a_tag.clear()
            a_tag.string = matched_uid
            a_tag["href"] = f"/{matched_uid}"
            a_tag["class"] = "u-url mention"
            a_tag.attrs.pop("target", None)
            continue

        # 예외 방어 (Fallback)
        if text.startswith('@') and raw_href.startswith('http'):
            remote_url_match = re.match(r'https?://([^/]+)/(?:@|users/)([A-Za-z0-9_.-]+)', raw_href, re.IGNORECASE)
            if remote_url_match:
                domain = remote_url_match.group(1).lower()
                username = remote_url_match.group(2)
                if domain == urlparse(BASE_URL).hostname:
                    a_tag.string = f"@{username}"
                    a_tag["href"] = f"/@{username}"
                else:
                    a_tag.string = f"@{username}@{domain}"
                    a_tag["href"] = f"/@{username}@{domain}"
                a_tag["class"] = "u-url mention"
                a_tag.attrs.pop("target", None)
                continue

        # 해시태그 처리
        if text.startswith('#'):
            tag_name_match = re.search(r'#([^\s#@<]+)', text)
            if tag_name_match:
                tag_name = tag_name_match.group(1)
                a_tag.clear()
                a_tag.string = f"#{tag_name}"
                a_tag["href"] = f"/explore?q={quote(f'#{tag_name}')}"
                a_tag["class"] = "hashtag"
                a_tag.attrs.pop("target", None)
                continue

        # 일반 URL
        if text and re.match(r'^https?://', text):
            display = re.sub(r'^https?://', '', text)
            if len(display) > 40:
                display = display[:37] + "..."
            a_tag.clear()
            a_tag.string = display

    # 줄바꿈 및 직렬화 과정(기존 로직 동일)
    _finalize_html(soup)
    return _serialize_html(soup)


def process_local_post(text: str) -> str:
    # 1. 텍스트 정제
    text = text.replace('\r\n', '\n').replace('\r', '\n').strip('\n\r ')
    if not text:
        return ""

    # 2. 코드 블록 보호 (플레이스홀더 사용)
    code_blocks: list[str] = []
    # 2.1 마크다운 코드 블록 처리
    text = re.sub(r'```(\w*)\r?\n([\s\S]*?)```', functools.partial(_save_code_block, code_blocks=code_blocks), text)
    text = re.sub(r'```([^`\n]+?)```', lambda m: f'<pre><code>{m.group(1)}</code></pre>', text)

    # series: 처리
    text = re.sub(
        r'(?i)\bseries\s*:\s*(https?://[^\s<>"\')\]#]+)',
        lambda m: _make_internal_link(m, 'series'),
        text
    )
    # episode: 처리
    text = re.sub(
        r'(?i)\bepisode\s*:\s*(https?://[^\s<>"\')\]#]+)',
        lambda m: _make_internal_link(m, 'episode'),
        text
    )

    # 3. 생짜 URL 링크화 (코드 블록은 이미 보호됨)
    url_pattern = r'(?<!href=")(?<!src=")(?<!">)(https?://(?!.*/tags/)[^\s<>"\')\]#]+)'
    text = re.sub(url_pattern, r'<a href="\1" class="u-url" target="_blank" rel="noopener noreferrer">\1</a>', text)

    # 4. 나머지 마크다운 문법 변환
    text = re.sub(r'`([^`\n]+?)`', r'<code>\1</code>', text)
    text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
    text = re.sub(r'\*(.+?)\*', r'<em>\1</em>', text)
    text = text.replace('\n', '<br>')

    # 5. BeautifulSoup을 이용한 멘션/해시태그 파싱
    soup = BeautifulSoup(text, "html.parser")

    for text_node in list(soup.find_all(string=True)):
        # 이미 링크 안이거나, 코드 블록 내부 보호문자열이면 건너뜀
        if not text_node.parent or text_node.find_parent("a") or text_node.find_parent("code") or text_node.find_parent("pre"):
            continue

        text_str = str(text_node)
        # 멘션/태그 정규식
        new_text = re.sub(r'(?<![A-Za-z0-9_."=-])@([A-Za-z0-9_.-]+)@([A-Za-z0-9_.-]+\.[A-Za-z]{2,})(?![A-Za-z0-9_.-])',
                          r'<a href="/@\1@\2" class="u-url mention">@\1@\2</a>', text_str)
        new_text = re.sub(r'(?<![A-Za-z0-9_."=/-])@([A-Za-z0-9_.-]+)(?!@[A-Za-z0-9_.-]+\.)(?!@)(?![A-Za-z0-9_.-])',
                          r'<a href="/@\1" class="u-url mention">@\1</a>', new_text)
        new_text = re.sub(r'(?<![A-Za-z0-9_."=-])#([A-Za-z0-9가-힣_]+)(?![A-Za-z0-9가-힣_])',
                          lambda m: f'<a href="/explore?q={quote(f"#{m.group(1)}")}" rel="tag" class="mention hashtag">#{m.group(1)}</a>', new_text)
        if new_text != text_str:
            new_soup = BeautifulSoup(new_text, "html.parser")
            for child in list(new_soup.contents):
                text_node.insert_before(child.extract())
            text_node.extract()

    # 6. 복원: 보호했던 코드 블록 다시 삽입
    final_html = str(soup)
    for i, block in enumerate(code_blocks):
        final_html = final_html.replace(f'\x00codeblock_{i}\x00', block)

    # 7. 최종 마무리
    soup = BeautifulSoup(final_html, "html.parser")
    _finalize_html(soup)
    return _serialize_html(soup)


def extract_mentions_from_remote(post: dict) -> list[dict]:
    """ActivityPub 데이터에서 멘션된 유저의 handle과 href 정보를 추출합니다."""
    obj_data = post.get("object", post) if isinstance(post.get("object"), dict) else post
    raw_tags = obj_data.get("tag", []) or []

    mentions = []
    # 중복 방지를 위한 딕셔너리 키 기반 관리
    seen_handles = set()

    for t in raw_tags:
        if isinstance(t, dict) and t.get("type") == "Mention":
            handle = t.get("name")
            href = t.get("href")
            if handle and href and handle not in seen_handles:
                mentions.append({
                    "handle": handle.strip(),
                    "href": href.strip()
                })
                seen_handles.add(handle)
    return mentions


def extract_mentions_from_local(text: str) -> list[dict]:
    # 1. 풀 핸들: @user@domain (우선순위 높음)
    full_pattern = r'@([A-Za-z0-9_.-]+)@([A-Za-z0-9_.-]+\.[A-Za-z]{2,})'
    # 2. 단축 핸들: @user (도메인 형식이 뒤에 붙지 않는 경우만 매칭)
    # (?!...) : 뒤에 @domain 형태가 오지 않아야 함
    # (?![A-Za-z0-9_.-]) : 풀 핸들의 일부(접두사)를 잘못 매칭하지 않도록 방지
    short_pattern = r'(?<![A-Za-z0-9_./])@([A-Za-z0-9_.-]+)(?!@[A-Za-z0-9_.-]+\.[A-Za-z]{2,})(?![A-Za-z0-9_.-])'

    mentions = []
    seen_handles = set()

    # 풀 핸들 매칭
    for m in re.finditer(full_pattern, text):
        handle = f"@{m.group(1)}@{m.group(2)}"
        if handle not in seen_handles:
            mentions.append({
                "handle": handle,
                "href": f'https://{m.group(2)}/users/{m.group(1)}'
            })
            seen_handles.add(handle)

    # 단축 핸들 매칭
    for m in re.finditer(short_pattern, text):
        user_part = m.group(1) # @ 제외한 순수 유저명
        handle = f"@{user_part}"
        parsed_url = urlparse(BASE_URL)
        domain = parsed_url.netloc or parsed_url.path
        if handle not in seen_handles:
            mentions.append({
                "handle": f"@{user_part}@{domain}",
                "href": f'https://{domain}/users/{user_part}'
            })
            seen_handles.add(handle)
    return mentions


def _save_code_block(m, code_blocks):
    code_blocks.append(f'<pre><code>{m.group(2).rstrip()}</code></pre>')
    return f'\x00codeblock_{len(code_blocks) - 1}\x00'


def _make_internal_link(match, label):
    url = match.group(1)
    parsed = urlparse(url)
    # 만약 우리 도메인 내부 URL이라면 경로(path)만 추출 (예: /series/1/episodes/1)
    # 외부 도메인이라면 원본 URL 그대로 유지
    path = parsed.path if parsed.path else url
    return f'{label}: <a href="{path}" class="u-url {label}-link">{url}</a>'

