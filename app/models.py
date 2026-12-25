import uuid

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import object_session, relationship

from app.config.settings import BASE_URL
from app.db.database import Base
from app.utils.datetime import get_24hours_later, now


def generate_uuid():
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    uuid = Column(String(36), default=generate_uuid, unique=True, nullable=False)
    username = Column(String(64), unique=True, nullable=False, index=True)
    display_name = Column(String(128), default="")
    summary = Column(Text, default="")
    email = Column(String(255), unique=True, default="")
    email_verified = Column(Boolean, default=False)
    verification_token = Column(String(128), default="")
    verification_token_expires_at = Column(DateTime(timezone=True), nullable=True)
    reset_token = Column(String(128), default="")
    reset_token_expires_at = Column(DateTime(timezone=True), nullable=True)
    recent_ips = Column(JSON, default=list)
    is_suspended = Column(Boolean, default=False)
    suspended_at = Column(DateTime(timezone=True), nullable=True)
    is_frozen = Column(Boolean, default=False)
    is_deactivated = Column(Boolean, default=False)
    is_sensitive = Column(Boolean, default=False)
    is_limited = Column(Boolean, default=False)
    is_deceased = Column(Boolean, default=False)
    moderation_note = Column(Text, default="")
    password_hash = Column(String(255), nullable=False)

    # ActivityPub
    private_key = Column(Text, nullable=False)
    public_key = Column(Text, nullable=False)
    inbox_url = Column(String(512))
    outbox_url = Column(String(512))
    followers_url = Column(String(512))
    following_url = Column(String(512))
    remote_followers_count = Column(Integer, default=0)
    remote_following_count = Column(Integer, default=0)

    is_remote = Column(Boolean, default=False)
    is_admin = Column(Boolean, default=False)
    role = Column(String(16), default="user")
    remote_url = Column(String(512), default="")
    profile_url = Column(String(512), default="")
    shared_inbox_url = Column(String(512), default="")
    profile_image = Column(String(512), default="")
    header_image = Column(String(512), default="")
    default_visibility = Column(String(16), default="public")
    episode_default_visibility = Column(String(16), default="public")
    is_locked = Column(Boolean, default=False)
    show_badge = Column(Boolean, default=False)
    is_bot = Column(Boolean, default=False)
    deck_mode = Column(Boolean, default=False)
    supports_series = Column(Boolean, default=False, nullable=False, server_default="0")
    display_handle = Column(String(64), default="")
    follow_list_visibility = Column(String(16), default="public")
    deck_columns = Column(JSON)
    custom_fields = Column(JSON, default=list)
    profile_hashtags = Column(JSON, default=list)
    enable_reactions = Column(Boolean, default=True)
    post_lifetime = Column(Integer, default=0)
    post_lifetime_exceptions = Column(JSON, default=list)
    pinned_posts = Column(JSON, default=list)
    pinned_series = Column(JSON, default=list)
    aliases = Column(JSON, default=list)
    moved_to = Column(String(512), default="")

    created_at = Column(DateTime(timezone=True), default=now)
    remote_created_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)
    session_token = Column(String(64), default="")

    posts = relationship("Post", back_populates="author", foreign_keys="Post.author_id",
                         cascade="all, delete-orphan", lazy="noload")
    novels = relationship("Novel", back_populates="author", cascade="all, delete-orphan", lazy="noload")

    def actor_uri(self):
        if self.is_remote and self.remote_url:
            return self.remote_url
        return f"{BASE_URL}/users/{self.username}"

    def followers_uri(self):
        return f"{BASE_URL}/users/{self.username}/followers"

    def following_uri(self):
        return f"{BASE_URL}/users/{self.username}/following"

    def inbox_uri(self):
        return f"{BASE_URL}/users/{self.username}/inbox"

    def outbox_uri(self):
        return f"{BASE_URL}/users/{self.username}/outbox"

    def featured_uri(self):
        return f"{BASE_URL}/users/{self.username}/featured"


class Role(Base):
    __tablename__ = "roles"

    id = Column(Integer, primary_key=True)
    name = Column(String(16), unique=True, nullable=False, index=True)
    label = Column(String(50), default="")
    permissions = Column(JSON, default=list)

    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)


class Follow(Base):
    __tablename__ = "follows"

    id = Column(Integer, primary_key=True)
    follower_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    following_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    accepted = Column(Boolean, default=True)
    activity_id = Column(String(1024), default="")
    notify_on_post = Column(Boolean, default=False)
    show_boosts = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), default=now)

    follower = relationship("User", foreign_keys=[follower_id], lazy="selectin")
    following = relationship("User", foreign_keys=[following_id], lazy="selectin")


class SeriesFollow(Base):
    __tablename__ = "series_follows"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    novel_id = Column(Integer, ForeignKey("novels.id"), nullable=False, index=True)
    accepted = Column(Boolean, default=True, nullable=False, server_default="1")
    ap_activity_id = Column(String(1024), default="")
    created_at = Column(DateTime(timezone=True), default=now)

    user = relationship("User", lazy="selectin")
    novel = relationship("Novel", lazy="selectin")


class TagFollow(Base):
    """해시태그 팔로우.

    target_type으로 게시글 태그("post")와 시리즈 태그("series") 팔로우를
    구분한다. 지금은 게시글 태그만 사용하지만, 같은 Tag를 공유하므로
    시리즈 해시태그 팔로우를 추가할 때도 이 테이블을 그대로 쓴다.
    """
    __tablename__ = "tag_follows"
    __table_args__ = (
        UniqueConstraint("user_id", "tag_id", "target_type", name="uq_tag_follows_user_tag_type"),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    tag_id = Column(Integer, ForeignKey("tags.id"), nullable=False, index=True)
    target_type = Column(String(16), default="post", nullable=False, server_default="post")
    created_at = Column(DateTime(timezone=True), default=now)

    tag = relationship("Tag", lazy="selectin")


class UserList(Base):
    """사용자가 만든 비공개 계정 리스트.

    Mastodon/Misskey의 리스트와 같이 서버 로컬 전용이며 ActivityPub으로
    연합되지 않는다. 리스트에 담긴 계정의 글만 모아 보는 타임라인에 쓴다.
    """
    __tablename__ = "user_lists"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    title = Column(String(100), nullable=False, default="")
    # Mastodon 4.x 호환 필드. 지금은 "list" 기본값만 사용하고 UI는 열지 않는다.
    replies_policy = Column(String(16), default="list", nullable=False, server_default="list")
    exclusive = Column(Boolean, default=False, nullable=False, server_default="0")
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)

    members = relationship("UserListMember", back_populates="list", cascade="all, delete-orphan",
                           lazy="selectin", order_by="UserListMember.id")


class UserListMember(Base):
    __tablename__ = "user_list_members"
    __table_args__ = (
        UniqueConstraint("list_id", "member_id", name="uq_user_list_members_list_member"),
    )

    id = Column(Integer, primary_key=True)
    list_id = Column(Integer, ForeignKey("user_lists.id", ondelete="CASCADE"), nullable=False, index=True)
    member_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    # 리스트 타임라인에서 이 멤버의 부스트(리부스트) 노출 여부.
    show_boosts = Column(Boolean, default=True, nullable=False, server_default="1")
    created_at = Column(DateTime(timezone=True), default=now)

    list = relationship("UserList", back_populates="members", lazy="noload")
    member = relationship("User", lazy="selectin")


post_tags = Table(
    "post_tags", Base.metadata,
    Column("post_id", Integer, ForeignKey("posts.id"), primary_key=True),
    Column("tag_id", Integer, ForeignKey("tags.id"), primary_key=True),
)


class Post(Base):
    __tablename__ = "posts"

    id = Column(Integer, primary_key=True)
    uuid = Column(String(36), default=generate_uuid, unique=True, nullable=False)
    number = Column(String(16), default="", nullable=False)
    author_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    content = Column(Text, nullable=False)
    summary = Column(String(512), default="")

    # Visibility: public, home, followers, mention
    visibility = Column(String(16), default="public", nullable=False)
    mentioned_user_ids = Column(JSON, default=list)

    # ActivityPub IDs
    ap_id = Column(String(1024), unique=True)
    # Human-facing web URL for remote posts (AP object's "url" field)
    remote_url = Column(String(1024), default="")
    in_reply_to_id = Column(Integer, ForeignKey("posts.id"), index=True)
    in_reply_to_ap_id = Column(String(1024), default="")

    # Boost pointer: if set, this post is a boost of another post
    boost_of_id = Column(Integer, ForeignKey("posts.id", ondelete="SET NULL"), nullable=True, index=True)

    # Quote pointer: if set, this post quotes another post
    quote_of_id = Column(Integer, ForeignKey("posts.id", ondelete="SET NULL"), nullable=True, index=True)
    quote_of_ap_id = Column(String(1024), default="")

    # Novel post (if this post is a novel episode announcement)
    novel_id = Column(Integer, ForeignKey("novels.id", ondelete="SET NULL"), nullable=True)
    episode_id = Column(Integer, ForeignKey("episodes.id", ondelete="SET NULL"), nullable=True)

    is_deleted = Column(Boolean, default=False)
    is_pinned = Column(Boolean, default=False)
    is_dm = Column(Boolean, default=False)
    is_sensitive = Column(Boolean, default=False)
    original_visibility = Column(String(16), default="")
    media_attachments = Column(JSON, default=list)
    poll_data = Column(JSON, nullable=True)
    link_preview = Column(JSON, nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=True)
    tag_list = relationship("Tag", secondary=post_tags, lazy="selectin")
    created_at = Column(DateTime(timezone=True), default=now)
    # 마지막 수정 시각. 수정 이력은 post_edits 테이블에 이전 버전으로 남는다.
    edited_at = Column(DateTime(timezone=True), nullable=True)

    author = relationship("User", back_populates="posts", foreign_keys=[author_id], lazy="selectin")
    parent = relationship("Post", back_populates="replies", remote_side=[id], foreign_keys=[in_reply_to_id], lazy="selectin")
    replies = relationship("Post", back_populates="parent", foreign_keys=[in_reply_to_id], lazy="selectin")
    boost_of = relationship("Post", foreign_keys=[boost_of_id], remote_side=[id], lazy="noload")
    quote_of = relationship("Post", foreign_keys=[quote_of_id], remote_side=[id], lazy="noload")
    # likes/boosts/replies는 지연 로딩이 기본. 인기 글의 Like 수만큼 ORM
    # 객체가 매 조회마다 메모리로 올라오는 selectin 폭탄을 막는다.
    # 카운트는 아래 *_count 프로퍼티(서브쿼리) 또는 serializers의 배치
    # 집계(_post_counts)를 사용한다. 일괄 로딩이 필요한 경로에서만
    # selectinload()를 명시한다.
    likes = relationship("Like", back_populates="post", cascade="all, delete-orphan", lazy="select")
    boosts = relationship("Boost", back_populates="post", cascade="all, delete-orphan", lazy="select")
    votes = relationship("Vote", back_populates="post", cascade="all, delete-orphan", lazy="noload")
    novel = relationship("Novel", foreign_keys=[novel_id], lazy="selectin")
    episode = relationship("Episode", foreign_keys=[episode_id], lazy="selectin")
    edits = relationship("PostEdit", back_populates="post", cascade="all, delete-orphan",
                         lazy="noload", order_by="PostEdit.id")

    def _scalar_count(self, column_model, *filters):
        s = object_session(self)
        if s is None or self.id is None:
            return 0
        return s.query(func.count(column_model.id)).filter(*filters).scalar() or 0

    @property
    def likes_count(self):
        return self._scalar_count(Like, Like.post_id == self.id)

    @property
    def boosts_count(self):
        return self._scalar_count(Boost, Boost.post_id == self.id)

    @property
    def replies_count(self):
        # 삭제된 답글 제외 — serializers._load_counts_batch와 동일 조건
        return self._scalar_count(Post, Post.in_reply_to_id == self.id, Post.is_deleted == False)


class PostEdit(Base):
    """게시글의 이전 버전 스냅샷.

    수정할 때마다 '수정 직전' 버전을 한 행씩 남긴다. 현재 버전은 Post 본체에
    있으므로 이 테이블에는 과거 버전만 저장한다. 작성 시각(created_at)은 해당
    버전이 게시/수정된 시각이며, 정렬은 id 기준으로 안정적으로 처리한다.
    """
    __tablename__ = "post_edits"

    id = Column(Integer, primary_key=True)
    post_id = Column(Integer, ForeignKey("posts.id", ondelete="CASCADE"), nullable=False, index=True)
    content = Column(Text, nullable=False)
    summary = Column(String(512), default="")
    visibility = Column(String(16), default="public", nullable=False)
    is_sensitive = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=now)

    post = relationship("Post", back_populates="edits", lazy="noload")


class Vote(Base):
    __tablename__ = "votes"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    post_id = Column(Integer, ForeignKey("posts.id"), nullable=False, index=True)
    option_index = Column(Integer, nullable=False)
    ap_id = Column(String(1024), unique=True, nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)
    expires_at = Column(DateTime(timezone=True), default=get_24hours_later)

    user = relationship("User", lazy="selectin")
    post = relationship("Post", back_populates="votes", lazy="selectin")


class Like(Base):
    __tablename__ = "likes"
    __table_args__ = (
        UniqueConstraint("user_id", "post_id", name="uq_likes_user_post"),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    post_id = Column(Integer, ForeignKey("posts.id"), nullable=False, index=True)
    ap_id = Column(String(1024), unique=True)
    reaction = Column(String(100), nullable=True)
    # 원격 커스텀 이모지 리액션은 shortcode만으로 구분되지 않으므로 이모지 출처
    # 도메인을 함께 저장해 서버별 배지를 분리한다. 로컬/유니코드는 "".
    reaction_domain = Column(String(128), nullable=False, default="", server_default="")
    created_at = Column(DateTime(timezone=True), default=now)

    user = relationship("User", lazy="selectin")
    post = relationship("Post", back_populates="likes", lazy="selectin")


class Boost(Base):
    __tablename__ = "boosts"
    __table_args__ = (
        UniqueConstraint("user_id", "post_id", name="uq_boosts_user_post"),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    post_id = Column(Integer, ForeignKey("posts.id"), nullable=False, index=True)
    ap_id = Column(String(1024), unique=True)
    created_at = Column(DateTime(timezone=True), default=now)

    user = relationship("User", lazy="selectin")
    post = relationship("Post", back_populates="boosts", lazy="selectin")


novel_tags = Table(
    "novel_tags", Base.metadata,
    Column("novel_id", Integer, ForeignKey("novels.id"), primary_key=True),
    Column("tag_id", Integer, ForeignKey("tags.id"), primary_key=True),
)


class Tag(Base):
    __tablename__ = "tags"

    id = Column(Integer, primary_key=True)
    name = Column(String(128), unique=True, nullable=False, index=True)
    display_name = Column(String(128), nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)


class CustomEmoji(Base):
    __tablename__ = "custom_emojis"

    id = Column(Integer, primary_key=True)
    keyword = Column(String(128), nullable=False, index=True)
    file_name = Column(String(256), nullable=False)
    category = Column(String(64), default="")
    aliases = Column(JSON, default=list)
    source_url = Column(String(512), default="")
    domain = Column(String(128), default="")
    created_at = Column(DateTime(timezone=True), default=now)


class Novel(Base):
    __tablename__ = "novels"

    id = Column(Integer, primary_key=True)
    uuid = Column(String(36), default=generate_uuid, unique=True, nullable=False)
    number = Column(String(16), default="", nullable=False)
    author_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    title = Column(String(256), nullable=False)
    description = Column(Text, default="")
    cover_image = Column(String(512), default="")
    tags = Column(String(512), default="")
    status = Column(String(16), default="ongoing")
    is_published = Column(Boolean, default=True)
    is_sensitive = Column(Boolean, default=False)
    visibility = Column(String(16), default="public", nullable=False)
    # ActivityPub federation
    ap_id = Column(String(1024), unique=True, nullable=True)
    remote_url = Column(String(1024), default="")
    is_remote = Column(Boolean, default=False, nullable=False, server_default="0")
    is_deleted = Column(Boolean, default=False, nullable=False, server_default="0")
    fetched_at = Column(DateTime(timezone=True), nullable=True)
    # 시리즈 액터 서명용 키 (원격 시리즈는 비어 있음)
    private_key = Column(Text, nullable=True)
    public_key = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)

    author = relationship("User", back_populates="novels", lazy="selectin")
    episodes = relationship("Episode", back_populates="novel", cascade="all, delete-orphan",
                            order_by="Episode.episode_number", lazy="selectin")
    tag_list = relationship("Tag", secondary=novel_tags, lazy="selectin")
    notices = relationship("SeriesNotice", back_populates="novel", cascade="all, delete-orphan",
                           order_by="SeriesNotice.is_pinned.desc(), SeriesNotice.created_at.desc()", lazy="selectin")

    @property
    def episode_count(self):
        return len(self.episodes) if self.episodes is not None else 0

    @property
    def total_views(self):
        if self.episodes is not None:
            return sum(e.views for e in self.episodes)
        return 0


class SeriesNotice(Base):
    __tablename__ = "series_notices"
    __table_args__ = (
        Index("ix_series_notices_novel_created", "novel_id", "created_at"),
    )

    id = Column(Integer, primary_key=True)
    uuid = Column(String(36), default=generate_uuid, unique=True, nullable=False)
    novel_id = Column(Integer, ForeignKey("novels.id"), nullable=False, index=True)
    title = Column(String(256), nullable=False)
    content = Column(Text, nullable=False)
    is_pinned = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)

    novel = relationship("Novel", back_populates="notices", lazy="selectin")


class Episode(Base):
    __tablename__ = "episodes"
    __table_args__ = (
        Index("ix_episodes_novel_created", "novel_id", "created_at"),
    )

    id = Column(Integer, primary_key=True)
    uuid = Column(String(36), default=generate_uuid, unique=True, nullable=False)
    novel_id = Column(Integer, ForeignKey("novels.id"), nullable=False, index=True)
    episode_number = Column(Integer, nullable=False)
    title = Column(String(256), nullable=False)
    content = Column(Text, nullable=False)
    summary = Column(Text, default="")
    comment = Column(Text, default="")
    audio_url = Column(String(512), default="")
    view_mode = Column(String(16), default="text")
    comic_view_mode = Column(String(16), default="paged")
    image_urls = Column(JSON, default=list)
    reading_direction = Column(String(8), default="ltr")
    views = Column(Integer, default=0)
    is_published = Column(Boolean, default=True)
    page_mode = Column(Boolean, default=False)
    # ActivityPub federation
    ap_id = Column(String(1024), unique=True, nullable=True)
    remote_url = Column(String(1024), default="")
    is_remote = Column(Boolean, default=False, nullable=False, server_default="0")
    is_deleted = Column(Boolean, default=False, nullable=False, server_default="0")
    fetched_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)

    novel = relationship("Novel", back_populates="episodes", lazy="selectin")

    # ActivityPub post ID (when announced)


class EpisodeDraft(Base):
    __tablename__ = "episode_drafts"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    novel_id = Column(Integer, ForeignKey("novels.id"), nullable=False, index=True)
    episode_id = Column(Integer, nullable=True)
    title = Column(String(256), default="")
    summary = Column(Text, default="")
    content = Column(Text, default="")
    comment = Column(Text, default="")
    view_mode = Column(String(16), default="text")
    comic_view_mode = Column(String(16), default="paged")
    image_urls = Column(JSON, default=list)
    reading_direction = Column(String(8), default="ltr")
    page_mode = Column(Boolean, default=False)
    audio_url = Column(String(512), default="")
    is_published = Column(Boolean, default=True)
    announce = Column(Boolean, default=False)
    announce_comment = Column(String(200), default="")
    visibility = Column(String(20), default="public")
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)


class Bookmark(Base):
    __tablename__ = "bookmarks"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    post_id = Column(Integer, ForeignKey("posts.id"), nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), default=now)

    user = relationship("User", lazy="selectin")
    post = relationship("Post", lazy="selectin")


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    from_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    notification_type = Column(String(32), nullable=False)  # follow, like, boost, reply, mention, moderation
    post_id = Column(Integer, ForeignKey("posts.id", ondelete="SET NULL"), nullable=True)
    metadata_json = Column(Text, default="")
    is_read = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=now)

    user = relationship("User", foreign_keys=[user_id], lazy="selectin")
    from_user = relationship("User", foreign_keys=[from_user_id], lazy="selectin")
    post = relationship("Post", lazy="selectin")


class ArchiveJob(Base):
    """서버에서 생성하는 계정 아카이브 작업.

    ZIP 파일은 공개 업로드 경로가 아닌 ARCHIVE_DIR에 저장하고, 완료되면
    사용자 본인에게만 다운로드 엔드포인트를 제공한다.
    """
    __tablename__ = "archive_jobs"

    id = Column(Integer, primary_key=True)
    uuid = Column(String(36), default=generate_uuid, unique=True, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    status = Column(String(16), default="pending", nullable=False, index=True)  # pending, processing, completed, failed
    file_path = Column(String(512), default="")
    size_bytes = Column(Integer, default=0)
    error = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)
    completed_at = Column(DateTime(timezone=True), nullable=True)

    user = relationship("User", lazy="selectin")


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    endpoint = Column(Text, nullable=False)
    p256dh = Column(Text, nullable=False)
    auth = Column(Text, nullable=False)
    device_name = Column(String(256), default="")
    created_at = Column(DateTime(timezone=True), default=now)


class LoginSession(Base):
    __tablename__ = "login_sessions"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    session_key = Column(String(64), unique=True, nullable=False, index=True)
    ip_address = Column(String(45), default="")
    user_agent = Column(Text, default="")
    # 이 세션에서 비밀번호 재입력 없이 전환할 수 있는 계정 id 목록 (계정 연결).
    # 토큰을 클라이언트에 저장하지 않고 서버가 전환 허용 여부를 판정한다.
    linked_user_ids = Column(JSON, default=list)
    last_active = Column(DateTime(timezone=True), default=now)
    created_at = Column(DateTime(timezone=True), default=now)


class ProfileNote(Base):
    __tablename__ = "profile_notes"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    content = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)

    user = relationship("User", foreign_keys=[user_id], lazy="selectin")
    target = relationship("User", foreign_keys=[target_user_id], lazy="selectin")


class Announcement(Base):
    __tablename__ = "announcements"

    id = Column(Integer, primary_key=True)
    uuid = Column(String(36), default=generate_uuid, unique=True, nullable=False)
    title = Column(String(256), nullable=False)
    content = Column(Text, nullable=False)
    starts_at = Column(DateTime(timezone=True), nullable=True)
    ends_at = Column(DateTime(timezone=True), nullable=True)
    poll_data = Column(JSON, nullable=True)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)

    created_by = relationship("User", lazy="selectin")


class AnnouncementRead(Base):
    __tablename__ = "announcement_reads"
    __table_args__ = (
        Index("ix_announcement_reads_announcement_user", "announcement_id", "user_id", unique=True),
    )

    id = Column(Integer, primary_key=True)
    announcement_id = Column(Integer, ForeignKey("announcements.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    is_read = Column(Boolean, default=False)
    notified_at = Column(DateTime(timezone=True), nullable=True)
    read_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)


class AnnouncementVote(Base):
    __tablename__ = "announcement_votes"
    __table_args__ = (
        Index("ix_announcement_votes_announcement_user", "announcement_id", "user_id", unique=True),
    )

    id = Column(Integer, primary_key=True)
    announcement_id = Column(Integer, ForeignKey("announcements.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    option_index = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)


class ServerRule(Base):
    __tablename__ = "server_rules"

    id = Column(Integer, primary_key=True)
    title = Column(String(256), nullable=False)
    description = Column(Text, default="")
    sort_order = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)


class Report(Base):
    __tablename__ = "reports"

    id = Column(Integer, primary_key=True)
    reporter_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    target_type = Column(String(32), nullable=False)  # post, novel, episode
    target_id = Column(Integer, nullable=False)
    reason = Column(Text, nullable=False)
    rule_ids = Column(JSON, default=list)
    status = Column(String(16), default="pending", nullable=False)  # pending, resolved, dismissed
    forward_to_remote = Column(Boolean, default=False)
    resolved_by_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)

    reporter = relationship("User", foreign_keys=[reporter_id], lazy="selectin")
    resolver = relationship("User", foreign_keys=[resolved_by_id], lazy="selectin")


class BlockedDomain(Base):
    __tablename__ = "blocked_domains"

    id = Column(Integer, primary_key=True)
    domain = Column(String(255), unique=True, nullable=False, index=True)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)

    created_by = relationship("User", lazy="selectin")


class FederationBlock(Base):
    __tablename__ = "federation_blocks"

    id = Column(Integer, primary_key=True)
    domain = Column(String(255), unique=True, nullable=False, index=True)
    reason = Column(String(512), default="")
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)

    created_by = relationship("User", lazy="selectin")


class AllowedServer(Base):
    __tablename__ = "allowed_servers"

    id = Column(Integer, primary_key=True)
    domain = Column(String(255), unique=True, nullable=False, index=True)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)

    created_by = relationship("User", lazy="selectin")


class MutedServer(Base):
    __tablename__ = "muted_servers"

    id = Column(Integer, primary_key=True)
    domain = Column(String(255), unique=True, nullable=False, index=True)
    muted = Column(Boolean, default=True)
    media_muted = Column(Boolean, default=False)
    created_by_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)

    created_by = relationship("User", lazy="selectin")


class AdminLog(Base):
    __tablename__ = "admin_logs"

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    username = Column(String(255), default="")
    action = Column(String(50), nullable=False, index=True)
    target_type = Column(String(50), nullable=True)
    target_id = Column(Integer, nullable=True)
    target_username = Column(String(255), default="")
    details = Column(Text, default="")
    ip_address = Column(String(45), default="")
    created_at = Column(DateTime(timezone=True), default=now)

    user = relationship("User", foreign_keys=[user_id], lazy="selectin")


class UserMute(Base):
    __tablename__ = "user_mutes"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    duration = Column(Integer, default=0)
    hide_notifications = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=now)
    user = relationship("User", foreign_keys=[user_id], lazy="selectin")
    target_user = relationship("User", foreign_keys=[target_user_id], lazy="selectin")


class UserBlock(Base):
    __tablename__ = "user_blocks"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    target_user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)
    user = relationship("User", foreign_keys=[user_id], lazy="selectin")
    target_user = relationship("User", foreign_keys=[target_user_id], lazy="selectin")


class SeriesMute(Base):
    __tablename__ = "series_mutes"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    novel_id = Column(Integer, ForeignKey("novels.id"), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)


class KeywordMute(Base):
    __tablename__ = "keyword_mutes"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    keyword = Column(String(512), nullable=False)
    name = Column(String(128), default="")
    mode = Column(String(8), default="or")
    is_regex = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=now)


class EpisodeView(Base):
    __tablename__ = "episode_views"
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    episode_id = Column(Integer, ForeignKey("episodes.id"), nullable=False)
    viewed_at = Column(DateTime(timezone=True), default=now)


class ServerSetting(Base):
    __tablename__ = "server_settings"

    id = Column(Integer, primary_key=True)
    server_name = Column(String(255), default="WRIT")
    server_description = Column(Text, default="")
    logo = Column(String(512), default="")
    favicon = Column(String(512), default="")
    app_icon = Column(String(512), default="")
    admin_ids = Column(String(512), default="")
    admin_email = Column(String(255), default="")
    federation_mode = Column(String(16), default="blacklist")
    enable_reactions = Column(Boolean, default=True)
    vapid_private_key = Column(Text, default="")
    vapid_public_key = Column(Text, default="")

    @classmethod
    def get(cls, session):
        s = session.query(cls).first()
        if not s:
            s = cls(server_name="WRIT")
            session.add(s)
            session.commit()
        return s


class ProcessedActivity(Base):
    __tablename__ = "processed_activities"

    id = Column(String(1024), primary_key=True)
    # processing: 처리 중(retry 대상), done: 완료. 기존 행은 done으로 간주한다.
    status = Column(String(16), nullable=False, default="done", server_default="done")
    created_at = Column(DateTime(timezone=True), default=now)


class RemoteMedia(Base):
    __tablename__ = "remote_media"

    id = Column(Integer, primary_key=True)
    remote_url = Column(String(1024), nullable=False, index=True)
    local_url = Column(String(512), nullable=False)
    size = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), default=now)
    expires_at = Column(DateTime(timezone=True), nullable=True)


class MediaAsset(Base):
    """Content-hash dedupe index for uploaded local media.

    Rows are removed together with the stored file when nothing references it.
    """
    __tablename__ = "media_assets"

    id = Column(Integer, primary_key=True)
    sha256 = Column(String(64), unique=True, nullable=False, index=True)
    storage_key = Column(String(512), nullable=False, index=True)
    url = Column(String(512), nullable=False)
    media_type = Column(String(16), default="image", nullable=False)
    size = Column(Integer, default=0)
    content_type = Column(String(128), default="")
    created_at = Column(DateTime(timezone=True), default=now)


class PendingDelivery(Base):
    __tablename__ = "pending_deliveries"

    id = Column(Integer, primary_key=True)
    inbox_url = Column(String(512), nullable=False)
    activity_json = Column(Text, nullable=False)
    sender_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    # 시리즈 액터처럼 실제 서명 액터가 sender와 다를 때 사용한다.
    actor_uri = Column(String(1024), default="")
    status = Column(String(16), default="pending")  # pending, failed
    attempts = Column(Integer, default=0)
    last_error = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), default=now, onupdate=now)


class MastodonApp(Base):
    __tablename__ = "mastodon_apps"

    id = Column(Integer, primary_key=True)
    # Nullable for apps registered through the public Mastodon-compatible
    # POST /api/v1/apps endpoint.  Apps created from the developer settings UI
    # are owned by the logged-in user.
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    client_name = Column(String(256), nullable=False)
    redirect_uris = Column(Text, default="urn:ietf:wg:oauth:2.0:oob")
    scopes = Column(String(256), default="read write push")
    website = Column(String(512), default="")
    client_id = Column(String(128), unique=True, nullable=False, index=True)
    client_secret = Column(String(128), nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)


class MastodonAccessToken(Base):
    __tablename__ = "mastodon_access_tokens"

    id = Column(Integer, primary_key=True)
    app_id = Column(Integer, ForeignKey("mastodon_apps.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    access_token = Column(String(256), unique=True, nullable=False, index=True)
    scopes = Column(String(256), default="read write push")
    created_at = Column(DateTime(timezone=True), default=now)

    app = relationship("MastodonApp", lazy="selectin")
    user = relationship("User", lazy="selectin")


class MastodonAuthorizationCode(Base):
    __tablename__ = "mastodon_authorization_codes"

    id = Column(Integer, primary_key=True)
    code = Column(String(128), unique=True, nullable=False, index=True)
    app_id = Column(Integer, ForeignKey("mastodon_apps.id"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    redirect_uri = Column(Text, default="")
    scopes = Column(String(256), default="read write push")
    used = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), default=now)

