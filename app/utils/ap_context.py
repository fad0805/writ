"""Shared JSON-LD context terms for WRIT ActivityPub extensions."""

from typing import Any

WRIT_NS = "https://github.com/fad0805/writ/ns#"

WRIT_CONTEXT: dict[str, Any] = {
    "writ": WRIT_NS,
    "Series": "writ:Series",
    "Episode": "writ:Episode",
    "writ:owner": {"@id": "writ:owner", "@type": "@id"},
    "writ:episodes": {"@id": "writ:episodes", "@type": "@id"},
    "writ:series": {"@id": "writ:series", "@type": "@id"},
    "writ:episodeNumber": {"@id": "writ:episodeNumber"},
    "writ:episodeCount": {"@id": "writ:episodeCount"},
    "writ:seriesStatus": {"@id": "writ:seriesStatus"},
    "writ:seriesVisibility": {"@id": "writ:seriesVisibility"},
    "writ:comment": {"@id": "writ:comment"},
    "writ:viewMode": {"@id": "writ:viewMode"},
    "writ:comicViewMode": {"@id": "writ:comicViewMode"},
    "writ:readingDirection": {"@id": "writ:readingDirection"},
    "writ:pageMode": {"@id": "writ:pageMode"},
    "writ:audioUrl": {"@id": "writ:audioUrl"},
    "writ:imageUrls": {"@id": "writ:imageUrls"},
    "writ:supportsSeries": {"@id": "writ:supportsSeries"},
}
