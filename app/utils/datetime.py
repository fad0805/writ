import datetime

KST = datetime.timezone(datetime.timedelta(hours=9))

def _fmt_dt(dt: datetime.datetime | None) -> str | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.UTC)
    return dt.astimezone(KST).isoformat()


def _parse_ap_datetime(value) -> datetime.datetime | None:
    """Parse an ActivityPub timestamp (e.g. actor `published`) into an aware datetime."""
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value:
        return None
    try:
        dt = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.UTC)
    return dt


def account_created_at(user):
    """Account creation time shown to users (remote accounts use actor `published`)."""
    remote_created = getattr(user, "remote_created_at", None)
    if getattr(user, "is_remote", False) and remote_created is not None:
        return remote_created
    return getattr(user, "created_at", None)


def now():
    return datetime.datetime.now(datetime.UTC)

def get_24hours_later():
    return datetime.datetime.now(datetime.UTC) + datetime.timedelta(days=1)

