"""Bilingual Vietnamese + English gaming query parser and constraint extractor."""

from __future__ import annotations

import re
from typing import Any

# Mapping Vietnamese gaming terms/phrases -> Steam tags / English keywords
VI_TO_EN_GAMING_MAP: list[tuple[str, str]] = [
    ("nhập vai", "RPG Role-Playing"),
    ("thế giới mở", "Open World"),
    ("bắn súng", "Shooter FPS Third-Person Shooter"),
    ("kinh dị", "Horror Psychological Horror"),
    ("sinh tồn", "Survival"),
    ("chiến thuật", "Strategy Tactical"),
    ("phiêu lưu", "Adventure"),
    ("giải đố", "Puzzle"),
    ("hành động", "Action"),
    ("mô phỏng", "Simulation"),
    ("đua xe", "Racing Driving"),
    ("thể thao", "Sports"),
    ("cốt truyện", "Story Rich Narrative"),
    ("chơi cùng bạn", "Co-op Online Co-Op Multiplayer"),
    ("đồng đội", "Co-op Team-Based Multiplayer"),
    ("nhiều người", "Multiplayer Online Co-Op"),
    ("chơi đơn", "Singleplayer"),
    ("thư giãn", "Casual Relaxing Cozy"),
    ("nhẹ nhàng", "Casual Relaxing Indie"),
    ("xây dựng", "Building Base Building Crafting"),
    ("chế tạo", "Crafting Survival"),
    ("miễn phí", "Free to Play"),
    ("học sinh", "Free to Play Casual"),
    ("vui nhộn", "Funny Comedy"),
    ("hài hước", "Funny Comedy"),
    ("đồ họa pixel", "Pixel Graphics Retro"),
    ("pixel", "Pixel Graphics"),
    ("hoạt hình", "Anime Stylized"),
    ("anime", "Anime"),
    ("xác sống", "Zombies"),
    ("zombie", "Zombies"),
    ("thẻ bài", "Card Game Deckbuilding"),
    ("lén lút", "Stealth"),
    ("chặt chém", "Hack and Slash Action"),
    ("đối kháng", "Fighting"),
    ("quản lý", "Management Resource Management"),
    ("nông trại", "Farming Sim Life Sim"),
    ("không gian", "Space Sci-fi"),
    ("viễn tưởng", "Sci-fi Futuristic"),
    ("giả tưởng", "Fantasy"),
    ("lịch sử", "Historical"),
    ("chiến tranh", "War Military"),
    ("bóng tối", "Dark Atmospheric"),
    ("khó", "Difficult Souls-like"),
    ("roguelike", "Roguelike Roguelite"),
    ("souls", "Souls-like"),
    ("máy yếu", "2D Pixel Graphics Indie"),
    ("nhẹ máy", "2D Indie Casual"),
    ("giá rẻ", "Indie"),
]

SIMILAR_PATTERNS = [
    re.compile(r"(?:giống|tương tự|như game|kiểu như|kiểu)\s+([a-zA-Z0-9\s:'\-TM®]+)", re.IGNORECASE),
    re.compile(r"(?:similar to|like)\s+([a-zA-Z0-9\s:'\-TM®]+)", re.IGNORECASE),
]

PRICE_PATTERNS = [
    re.compile(r"(?:dưới|nhỏ hơn|tối đa|under|below|<|<=)\s*\$?\s*(\d+(?:\.\d+)?)\s*(?:\$|usd|đô)?", re.IGNORECASE),
    re.compile(r"\$\s*(\d+(?:\.\d+)?)\s*(?:or less|or under)", re.IGNORECASE),
]


def parse_user_query(
    text: str,
    selected_genres: list[str] | None = None,
) -> dict[str, Any]:
    """Parse Vietnamese/English user prompt into TF-IDF query string & structured filters."""
    raw_text = (text or "").strip()
    lower_text = raw_text.lower()
    genres = [g.strip() for g in (selected_genres or []) if g and g.strip()]

    # 1. Ánh xạ các cụm từ tiếng Việt sang từ khóa/tag tiếng Anh tương ứng trên Steam
    matched_vi_terms: list[str] = []
    expanded_terms: list[str] = []
    for vi_phrase, en_tags in VI_TO_EN_GAMING_MAP:
        if vi_phrase in lower_text:
            matched_vi_terms.append(vi_phrase)
            expanded_terms.append(en_tags)

    # 2. Trích xuất ràng buộc giá tối đa (vd: "miễn phí" -> 0.0, "dưới $15" -> 15.0)
    max_price: float | None = None
    if any(kw in lower_text for kw in ["miễn phí", "free to play", "free game", "chơi free", "0$"]):
        max_price = 0.0
    else:
        for pat in PRICE_PATTERNS:
            m = pat.search(raw_text)
            if m:
                try:
                    max_price = float(m.group(1))
                    break
                except ValueError:
                    pass

    # 3. Trích xuất ràng buộc hệ điều hành / thiết bị (macOS, Linux, Steam Deck)
    platforms: list[str] = []
    if re.search(r"\bmac(?:os)?\b", lower_text):
        platforms.append("mac")
    if re.search(r"\blinux\b", lower_text):
        platforms.append("linux")
    if "steam deck" in lower_text or "steamdeck" in lower_text:
        platforms.append("steam_deck")

    # 4. Trích xuất tên game mẫu nếu người dùng hỏi kiểu "giống Witcher 3", "similar to Hades"
    similar_to_hint: str | None = None
    for pat in SIMILAR_PATTERNS:
        m = pat.search(raw_text)
        if m:
            candidate = m.group(1).strip(" .,!?\"'")
            # Cắt bỏ các mệnh đề điều kiện giá/nền tảng ở phía sau tên game
            candidate = re.split(r"\b(?:giá|dưới|under|trên|on)\b", candidate, maxsplit=1, flags=re.IGNORECASE)[0].strip()
            if len(candidate) >= 2:
                similar_to_hint = candidate
                break

    # 5. Ghép thành chuỗi truy vấn chuẩn hóa cho TF-IDF
    query_parts: list[str] = []
    if genres:
        for g in genres:
            norm_tag = re.sub(r"[^a-z0-9]+", "_", g.lower()).strip("_")
            # Nhân đôi các thể loại người dùng chủ động tick chọn để tăng trọng số khớp
            query_parts.extend([g, norm_tag, g, norm_tag])
    if expanded_terms:
        query_parts.extend(expanded_terms)
    if raw_text:
        query_parts.append(raw_text)

    tfidf_query = " ".join(query_parts).strip()
    return {
        "raw_query": raw_text,
        "selected_genres": genres,
        "matched_vi_terms": matched_vi_terms,
        "expanded_terms": expanded_terms,
        "max_price": max_price,
        "platforms": platforms,
        "similar_to_hint": similar_to_hint,
        "tfidf_query": tfidf_query,
    }
