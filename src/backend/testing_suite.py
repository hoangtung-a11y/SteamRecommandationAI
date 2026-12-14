"""Software Testing Suite for Admin Console: White-box (Pytest) & Black-box (Test Cases)."""

from __future__ import annotations

import ast
import json
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from flask import Flask

import config

TESTS_DIR = config.BASE_DIR / "tests"
WHITEBOX_CACHE_PATH = config.DATA_PROCESSED_DIR / "whitebox_test_report.json"
BLACKBOX_CACHE_PATH = config.DATA_PROCESSED_DIR / "blackbox_test_report.json"

SUITE_META: dict[str, dict[str, str]] = {
    "test_data_pipeline.py": {
        "component": "Data Pipeline & Overrides",
        "target": "src/ai/preprocessing.py, src/backend/services.py",
    },
    "test_recommender.py": {
        "component": "AI Recommender & Metrics",
        "target": "src/ai/query_parser.py, recommender.py, evaluator.py",
    },
    "test_api_user.py": {
        "component": "User Web & Chatbot API",
        "target": "src/backend/routes_user.py",
    },
    "test_api_admin.py": {
        "component": "Admin Console API",
        "target": "src/backend/routes_admin.py",
    },
}

WHITEBOX_DESCRIPTIONS: dict[str, str] = {
    "test_raw_files_present_and_untouched": (
        "Kiểm tra sự tồn tại và tính toàn vẹn chỉ đọc (read-only) của 5 tệp dữ liệu gốc."
    ),
    "test_build_content_soup_handles_empty_fields": (
        "Kiểm tra nhánh xử lý chuỗi rỗng, chuẩn hóa bigram tag (open_world) và loại bỏ thẻ HTML."
    ),
    "test_rule7_unreviewed_games_not_treated_as_negative": (
        "Kiểm tra Rule 7: 13.262 game chưa có dòng trong recommendations.csv vẫn có bayesian_positive_rate > 0."
    ),
    "test_admin_overrides_safe_add_and_update": (
        "Kiểm tra nhánh thêm/sửa cô lập qua admin_overrides.json và cơ chế tự động tạo tệp sao lưu."
    ),
    "test_query_parser_bilingual_and_constraints": (
        "Kiểm tra phân tích cú pháp song ngữ Việt/Anh, trích xuất trần giá ($15, miễn phí $0) và nền tảng."
    ),
    "test_recommender_modes_and_constraints": (
        "Kiểm tra cả 3 nhánh thuật toán (content, popularity, hybrid), lọc giá <= $20 và sinh lời giải thích."
    ),
    "test_joblib_save_and_reload": (
        "Kiểm tra tuần tự hóa Joblib (save/load) giữ nguyên ma trận TF-IDF CSR và kết quả suy luận."
    ),
    "test_evaluation_metric_math": (
        "Kiểm chứng công thức toán học nội bộ của Precision@K, Recall@K và NDCG@K với nghiệm giải tích."
    ),
    "test_similar_games_and_hybrid_relevance_gating": (
        "Kiểm tra điều kiện Relevance-Gating (similarity_score > 0) trong Hybrid và thứ tự xếp hạng tất định."
    ),
    "test_user_home_and_health": (
        "Kiểm tra route giao diện người dùng (/) và cấu trúc trạng thái nạp mô hình tại /api/health."
    ),
    "test_genres_and_chat_endpoints": (
        "Kiểm tra các nhánh điều kiện tại /api/genres, /api/chat (200 OK, 400 rỗng) và /api/games/<id> (200, 404)."
    ),
    "test_admin_page_and_readonly_endpoints": (
        "Kiểm tra toàn bộ nhánh API chỉ đọc của Admin (dashboard, data, validate, summary, models, evaluation)."
    ),
    "test_admin_testing_endpoint": (
        "Kiểm tra luồng nội bộ /api/admin/test tính độ trễ và trả về điểm thành phần TF-IDF / Popularity."
    ),
    "test_admin_add_and_update_isolated": (
        "Kiểm tra nhánh POST (201) và PUT (200) cập nhật game cô lập trên tmp_path không chạm dữ liệu thật."
    ),
    "test_admin_software_testing_endpoints": (
        "Kiểm tra API danh mục kiểm thử hộp trắng (AST) và thực thi kịch bản kiểm thử hộp đen tự động."
    ),
}


def _load_json_safe(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return {}


def _save_json_safe(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)


def discover_whitebox_catalog() -> list[dict[str, Any]]:
    """Statically parse tests/test_*.py via AST to list every white-box unit/integration test."""
    ordered_names = list(SUITE_META.keys())
    all_files = sorted(TESTS_DIR.glob("test_*.py"), key=lambda p: (ordered_names.index(p.name) if p.name in ordered_names else 99, p.name))

    items: list[dict[str, Any]] = []
    idx = 1
    for path in all_files:
        try:
            source = path.read_text(encoding="utf-8")
            tree = ast.parse(source, filename=str(path))
        except (OSError, SyntaxError):
            continue

        meta = SUITE_META.get(
            path.name,
            {"component": "Unit / Integration Test", "target": f"tests/{path.name}"},
        )
        for node in tree.body:
            if isinstance(node, ast.FunctionDef) and node.name.startswith("test_"):
                assert_count = sum(1 for sub in ast.walk(node) if isinstance(sub, ast.Assert))
                doc = (ast.get_docstring(node) or "").strip()
                desc = WHITEBOX_DESCRIPTIONS.get(node.name) or doc or f"Kiểm thử hàm {node.name} trong {path.name}."
                nodeid = f"tests/{path.name}::{node.name}"
                items.append(
                    {
                        "id": f"WB-{idx:02d}",
                        "nodeid": nodeid,
                        "file": path.name,
                        "function": node.name,
                        "line": node.lineno,
                        "component": meta["component"],
                        "target": meta["target"],
                        "assertions_count": assert_count,
                        "description": desc,
                    }
                )
                idx += 1
    return items


def get_whitebox_report() -> dict[str, Any]:
    """Return discovered white-box test catalog merged with last cached pytest execution if available."""
    catalog = discover_whitebox_catalog()
    cached = _load_json_safe(WHITEBOX_CACHE_PATH)
    results_map: dict[str, dict[str, Any]] = cached.get("results_by_nodeid", {})

    merged: list[dict[str, Any]] = []
    passed = 0
    failed = 0
    not_run = 0
    for item in catalog:
        res = results_map.get(item["nodeid"])
        status = res.get("status", "not_run") if res else "not_run"
        if status == "passed":
            passed += 1
        elif status in {"failed", "error"}:
            failed += 1
        else:
            not_run += 1
        merged.append(
            {
                **item,
                "status": status,
                "duration_ms": res.get("duration_ms") if res else None,
                "message": res.get("message", "") if res else "",
            }
        )

    suites = sorted({x["file"] for x in catalog}, key=lambda n: (list(SUITE_META.keys()).index(n) if n in SUITE_META else 99, n))
    return {
        "methodology": "White-box Testing (Pytest AST & Branch/Assertion Verification)",
        "last_run_at": cached.get("last_run_at"),
        "last_suite": cached.get("last_suite"),
        "total_duration_ms": cached.get("total_duration_ms"),
        "suites": suites,
        "summary": {
            "total": len(merged),
            "passed": passed,
            "failed": failed,
            "not_run": not_run,
            "total_assertions": sum(x["assertions_count"] for x in merged),
        },
        "tests": merged,
    }


def run_whitebox_tests(suite: str = "all") -> dict[str, Any]:
    """Execute pytest on tests/ (or a specific test_*.py file) and parse JUnit XML per-test results."""
    catalog = discover_whitebox_catalog()
    valid_suites = {x["file"] for x in catalog}

    if suite and suite != "all":
        if suite not in valid_suites:
            raise ValueError(f"Tệp kiểm thử '{suite}' không hợp lệ.")
        target_arg = str(TESTS_DIR / suite)
    else:
        suite = "all"
        target_arg = str(TESTS_DIR)

    cached = _load_json_safe(WHITEBOX_CACHE_PATH)
    results_map: dict[str, dict[str, Any]] = cached.get("results_by_nodeid", {})

    t0 = time.perf_counter()
    with tempfile.TemporaryDirectory() as tmp_dir:
        xml_path = Path(tmp_dir) / "pytest_junit.xml"
        cmd = [
            sys.executable,
            "-m",
            "pytest",
            target_arg,
            f"--junitxml={xml_path}",
            "-q",
            "--tb=short",
            "--no-header",
        ]
        proc = subprocess.run(
            cmd,
            cwd=str(config.BASE_DIR),
            capture_output=True,
            text=True,
            timeout=240,
            check=False,
        )
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

        if xml_path.exists():
            root = ET.parse(xml_path).getroot()
            for tc in root.iter("testcase"):
                classname = tc.attrib.get("classname", "")
                name = tc.attrib.get("name", "")
                dur_ms = round(float(tc.attrib.get("time", "0") or 0.0) * 1000.0, 1)
                file_stem = classname.split(".")[-1]
                nodeid = f"tests/{file_stem}.py::{name}"

                failure_el = tc.find("failure")
                error_el = tc.find("error")
                skipped_el = tc.find("skipped")
                if failure_el is not None:
                    status = "failed"
                    msg = (failure_el.attrib.get("message") or failure_el.text or "").strip()[:400]
                elif error_el is not None:
                    status = "error"
                    msg = (error_el.attrib.get("message") or error_el.text or "").strip()[:400]
                elif skipped_el is not None:
                    status = "skipped"
                    msg = (skipped_el.attrib.get("message") or "").strip()[:240]
                else:
                    status = "passed"
                    msg = ""

                results_map[nodeid] = {
                    "status": status,
                    "duration_ms": dur_ms,
                    "message": msg,
                }
        elif proc.returncode != 0:
            raise RuntimeError(f"Không thể chạy pytest: {(proc.stderr or proc.stdout).strip()[:400]}")

    now_iso = datetime.now(timezone.utc).isoformat()
    _save_json_safe(
        WHITEBOX_CACHE_PATH,
        {
            "last_run_at": now_iso,
            "last_suite": suite,
            "total_duration_ms": elapsed_ms,
            "exit_code": proc.returncode,
            "results_by_nodeid": results_map,
        },
    )
    return get_whitebox_report()


BLACKBOX_SPEC: list[dict[str, str]] = [
    {
        "id": "TC-01",
        "category": "Giao diện Người dùng",
        "technique": "Phân vùng tương đương",
        "title": "Tải trang chủ & khung tìm kiếm game",
        "input": "GET /",
        "expected": "HTTP 200 OK, trả về HTML giao diện người dùng có thương hiệu SteamPulse AI.",
    },
    {
        "id": "TC-02",
        "category": "Giao diện Quản trị",
        "technique": "Phân vùng tương đương",
        "title": "Tải trang Admin Console",
        "input": "GET /admin",
        "expected": "HTTP 200 OK, hiển thị đầy đủ các phân hệ Quản trị, Kiểm thử hệ thống và Đánh giá mô hình.",
    },
    {
        "id": "TC-03",
        "category": "API Hệ thống",
        "technique": "Phân vùng tương đương",
        "title": "Kiểm tra trạng thái mô hình & danh sách thể loại",
        "input": "GET /api/health · GET /api/genres?limit=10",
        "expected": "HTTP 200 OK, status='ok', mô hình đã nạp >= 50.872 game và trả đúng 10 thể loại.",
    },
    {
        "id": "TC-04",
        "category": "API Gợi ý (Hybrid)",
        "technique": "Phân vùng tương đương",
        "title": "Truy vấn tiếng Việt tự nhiên với mô hình Hybrid",
        "input": "POST /api/chat {message: 'game nhập vai thế giới mở', mode: 'hybrid', top_k: 5}",
        "expected": "HTTP 200 OK, mở rộng từ khóa sang RPG/Open World, trả 5 game có similarity_score > 0 và lý do tiếng Việt.",
    },
    {
        "id": "TC-05",
        "category": "API Bộ lọc đa chiều",
        "technique": "Phân tích ràng buộc",
        "title": "Lọc kết hợp trần giá <= $15 và nền tảng Windows + Steam Deck",
        "input": "POST /api/chat {message: 'co-op survival', max_price: 15, platforms: ['win', 'steam_deck'], top_k: 5}",
        "expected": "HTTP 200 OK, 100% game trả về có price_final <= $15.00 và hỗ trợ cả Windows lẫn Steam Deck.",
    },
    {
        "id": "TC-06",
        "category": "API Ngôn ngữ tự nhiên",
        "technique": "Phân tích giá trị biên ($0)",
        "title": "Tự động nhận diện yêu cầu game miễn phí từ câu hỏi",
        "input": "POST /api/chat {message: 'game bắn súng miễn phí', top_k: 4}",
        "expected": "HTTP 200 OK, parsed_intent.max_price = 0.0 và toàn bộ game gợi ý có giá $0.00.",
    },
    {
        "id": "TC-07",
        "category": "Kiểm thử biên & Lỗi",
        "technique": "Giá trị biên rỗng",
        "title": "Từ chối truy vấn rỗng (không có mô tả và không chọn thể loại)",
        "input": "POST /api/chat {message: '', genres: []}",
        "expected": "HTTP 400 Bad Request, trả thông báo lỗi tiếng Việt rõ ràng, không gây lỗi 500.",
    },
    {
        "id": "TC-08",
        "category": "Kiểm thử biên & Lỗi",
        "technique": "Giá trị biên âm & sai miền",
        "title": "Từ chối mức giá âm (max_price = -5) và chế độ mode sai",
        "input": "POST /api/chat {message: 'rpg', max_price: -5} & {mode: 'invalid'}",
        "expected": "HTTP 400 Bad Request cho cả hai trường hợp đầu vào ngoài miền hợp lệ.",
    },
    {
        "id": "TC-09",
        "category": "API Chi tiết Game",
        "technique": "Phân vùng tương đương",
        "title": "Xem chi tiết game hợp lệ và danh sách game tương tự",
        "input": "GET /api/games/292030 (The Witcher 3: Wild Hunt)",
        "expected": "HTTP 200 OK, trả thông tin app_id=292030 kèm 6 game tương tự có similarity_score > 0.",
    },
    {
        "id": "TC-10",
        "category": "Kiểm thử biên & Lỗi",
        "technique": "ID ngoài danh mục",
        "title": "Truy cập App ID không tồn tại trong kho dữ liệu",
        "input": "GET /api/games/999999999",
        "expected": "HTTP 404 Not Found, trả thông báo JSON không tìm thấy app_id.",
    },
    {
        "id": "TC-11",
        "category": "API Quản trị Dữ liệu",
        "technique": "Kiểm tra toàn vẹn",
        "title": "Kiểm định chất lượng danh mục và an toàn tệp gốc",
        "input": "GET /api/admin/data/validate",
        "expected": "HTTP 200 OK, raw_files_intact = true, thống kê đầy đủ số lượng game thiếu mô tả/tags.",
    },
    {
        "id": "TC-12",
        "category": "API Đánh giá AI",
        "technique": "Đối chứng thực nghiệm",
        "title": "Truy xuất báo cáo Offline Top-K của 3 mô hình",
        "input": "GET /api/admin/evaluation",
        "expected": "HTTP 200 OK, đủ Precision@K, Recall@K, NDCG@K, Coverage@10 và Hybrid đạt NDCG@10 cao nhất.",
    },
]


def get_blackbox_report() -> dict[str, Any]:
    """Return the black-box test case specification merged with last cached live execution."""
    cached = _load_json_safe(BLACKBOX_CACHE_PATH)
    results_map: dict[str, dict[str, Any]] = cached.get("results_by_id", {})

    cases: list[dict[str, Any]] = []
    passed = 0
    failed = 0
    not_run = 0
    latencies: list[float] = []

    for spec in BLACKBOX_SPEC:
        res = results_map.get(spec["id"])
        status = res.get("status", "not_run") if res else "not_run"
        if status == "passed":
            passed += 1
        elif status == "failed":
            failed += 1
        else:
            not_run += 1
        if res and res.get("latency_ms") is not None:
            latencies.append(float(res["latency_ms"]))
        cases.append(
            {
                **spec,
                "status": status,
                "actual": res.get("actual", "Chưa chạy kiểm thử.") if res else "Chưa chạy kiểm thử.",
                "http_status": res.get("http_status") if res else None,
                "latency_ms": res.get("latency_ms") if res else None,
            }
        )

    avg_latency = round(sum(latencies) / len(latencies), 2) if latencies else None
    return {
        "methodology": "Black-box Testing (Equivalence Partitioning & Boundary Value Analysis)",
        "last_run_at": cached.get("last_run_at"),
        "total_duration_ms": cached.get("total_duration_ms"),
        "summary": {
            "total": len(cases),
            "passed": passed,
            "failed": failed,
            "not_run": not_run,
            "avg_latency_ms": avg_latency,
        },
        "cases": cases,
    }


def run_blackbox_tests(app: Flask) -> dict[str, Any]:
    """Execute all 12 black-box test cases against Flask test_client and measure real outputs."""
    client = app.test_client()
    results_map: dict[str, dict[str, Any]] = {}
    suite_t0 = time.perf_counter()

    def record(tc_id: str, ok: bool, http_code: int, actual: str, t_start: float) -> None:
        results_map[tc_id] = {
            "status": "passed" if ok else "failed",
            "http_status": http_code,
            "actual": actual,
            "latency_ms": round((time.perf_counter() - t_start) * 1000.0, 2),
        }

    # TC-01: GET /
    t0 = time.perf_counter()
    r = client.get("/")
    html = r.get_data(as_text=True)
    ok = r.status_code == 200 and "SteamPulse" in html
    record("TC-01", ok, r.status_code, f"HTTP {r.status_code} · Tải HTML trang chủ ({len(html):,} ký tự), có thương hiệu SteamPulse.", t0)

    # TC-02: GET /admin
    t0 = time.perf_counter()
    r = client.get("/admin")
    html = r.get_data(as_text=True)
    ok = r.status_code == 200 and "tab-testing" in html and "tab-evaluation" in html
    record("TC-02", ok, r.status_code, f"HTTP {r.status_code} · Tải HTML Admin ({len(html):,} ký tự), đủ phân hệ Kiểm thử & Đánh giá.", t0)

    # TC-03: GET /api/health & /api/genres?limit=10
    t0 = time.perf_counter()
    r_h = client.get("/api/health")
    r_g = client.get("/api/genres?limit=10")
    h_json = r_h.get_json() or {}
    g_json = r_g.get_json() or {}
    games_cnt = int((h_json.get("model") or {}).get("games_count") or 0)
    genres_cnt = len(g_json.get("genres") or [])
    ok = r_h.status_code == 200 and r_g.status_code == 200 and h_json.get("status") == "ok" and games_cnt >= 50872 and genres_cnt == 10
    record("TC-03", ok, r_h.status_code, f"HTTP {r_h.status_code} · status='{h_json.get('status')}', {games_cnt:,} games, trả về {genres_cnt} thể loại.", t0)

    # TC-04: POST /api/chat (Vietnamese Hybrid)
    t0 = time.perf_counter()
    r = client.post("/api/chat", json={"message": "game nhập vai thế giới mở", "mode": "hybrid", "top_k": 5})
    b = r.get_json() or {}
    recs = b.get("recommendations") or []
    sims_ok = len(recs) == 5 and all(float(x.get("similarity_score", 0)) > 0 and bool(x.get("explanation")) for x in recs)
    ok = r.status_code == 200 and b.get("model_used") == "hybrid" and sims_ok
    top_title = recs[0]["title"] if recs else "—"
    record("TC-04", ok, r.status_code, f"HTTP {r.status_code} · Trả {len(recs)} game (Top 1: {top_title}), mode={b.get('model_used')}, mọi sim > 0.", t0)

    # TC-05: POST /api/chat (Price + Platform filters)
    t0 = time.perf_counter()
    r = client.post(
        "/api/chat",
        json={"message": "co-op survival", "max_price": 15, "platforms": ["win", "steam_deck"], "top_k": 5},
    )
    b = r.get_json() or {}
    recs = b.get("recommendations") or []
    max_p = max((float(x.get("price_final", 999)) for x in recs), default=0.0)
    plat_ok = all("Windows" in (x.get("platforms") or []) and "Steam Deck" in (x.get("platforms") or []) for x in recs)
    ok = r.status_code == 200 and len(recs) == 5 and max_p <= 15.0 and plat_ok
    record("TC-05", ok, r.status_code, f"HTTP {r.status_code} · {len(recs)} game thỏa giá <= $15 (cao nhất ${max_p:.2f}), hỗ trợ Windows + Steam Deck.", t0)

    # TC-06: POST /api/chat (Free game extraction)
    t0 = time.perf_counter()
    r = client.post("/api/chat", json={"message": "game bắn súng miễn phí", "top_k": 4})
    b = r.get_json() or {}
    recs = b.get("recommendations") or []
    parsed_price = (b.get("parsed_intent") or {}).get("max_price")
    all_free = len(recs) == 4 and all(float(x.get("price_final", 1)) == 0.0 for x in recs)
    ok = r.status_code == 200 and parsed_price == 0.0 and all_free
    record("TC-06", ok, r.status_code, f"HTTP {r.status_code} · parsed max_price={parsed_price}, {len(recs)}/4 game có giá $0.00.", t0)

    # TC-07: POST /api/chat (Empty query boundary -> 400)
    t0 = time.perf_counter()
    r = client.post("/api/chat", json={"message": "", "genres": []})
    b = r.get_json() or {}
    err_msg = b.get("error", "")
    ok = r.status_code == 400 and bool(err_msg)
    record("TC-07", ok, r.status_code, f"HTTP {r.status_code} · Từ chối hợp lệ: \"{err_msg}\"", t0)

    # TC-08: POST /api/chat (Negative price & invalid mode -> 400)
    t0 = time.perf_counter()
    r_neg = client.post("/api/chat", json={"message": "rpg", "max_price": -5})
    r_mod = client.post("/api/chat", json={"message": "rpg", "mode": "invalid_mode"})
    ok = r_neg.status_code == 400 and r_mod.status_code == 400
    record("TC-08", ok, r_neg.status_code, f"HTTP {r_neg.status_code} (giá âm) & HTTP {r_mod.status_code} (mode sai) · Đều chặn đúng mã 400.", t0)

    # TC-09: GET /api/games/292030
    t0 = time.perf_counter()
    r = client.get("/api/games/292030")
    b = r.get_json() or {}
    game = b.get("game") or {}
    sim_list = b.get("similar_games") or []
    ok = r.status_code == 200 and game.get("app_id") == 292030 and len(sim_list) == 6 and all(float(x.get("similarity_score", 0)) > 0 for x in sim_list)
    record("TC-09", ok, r.status_code, f"HTTP {r.status_code} · {game.get('title', '—')} (#292030) kèm {len(sim_list)} game tương tự.", t0)

    # TC-10: GET /api/games/999999999 -> 404
    t0 = time.perf_counter()
    r = client.get("/api/games/999999999")
    b = r.get_json() or {}
    ok = r.status_code == 404 and "error" in b
    record("TC-10", ok, r.status_code, f"HTTP {r.status_code} · \"{b.get('error', '')}\"", t0)

    # TC-11: GET /api/admin/data/validate
    t0 = time.perf_counter()
    r = client.get("/api/admin/data/validate")
    b = r.get_json() or {}
    ok = r.status_code == 200 and b.get("raw_files_intact") is True
    record("TC-11", ok, r.status_code, f"HTTP {r.status_code} · raw_files_intact={b.get('raw_files_intact')}, tổng {b.get('total_games', 0):,} game.", t0)

    # TC-12: GET /api/admin/evaluation
    t0 = time.perf_counter()
    r = client.get("/api/admin/evaluation")
    b = r.get_json() or {}
    tr = b.get("test_results") or {}
    h_ndcg = float((tr.get("hybrid_tuned") or {}).get("ndcg@10", 0))
    c_ndcg = float((tr.get("content_based") or {}).get("ndcg@10", 0))
    p_ndcg = float((tr.get("popularity_baseline") or {}).get("ndcg@10", 0))
    ok = r.status_code == 200 and h_ndcg > c_ndcg and h_ndcg > p_ndcg
    record("TC-12", ok, r.status_code, f"HTTP {r.status_code} · NDCG@10: Hybrid={h_ndcg:.6f} > Content={c_ndcg:.6f} > Popularity={p_ndcg:.6f}.", t0)

    total_ms = round((time.perf_counter() - suite_t0) * 1000.0, 2)
    _save_json_safe(
        BLACKBOX_CACHE_PATH,
        {
            "last_run_at": datetime.now(timezone.utc).isoformat(),
            "total_duration_ms": total_ms,
            "results_by_id": results_map,
        },
    )
    return get_blackbox_report()
