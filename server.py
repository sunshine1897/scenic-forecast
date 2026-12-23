#!/usr/bin/env python3
"""
摄影气象景观预测 Web API + 手机端网页预览服务
- 纯 Python 标准库（http.server + sqlite3），零外部依赖
- 内置 SQLite 1小时网格缓存，适合本地调试与直接部署到 VPS
"""

import argparse
import datetime as dt
import json
import os
import sqlite3
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, Optional

from forecast_mvp import PRESET_LOCATIONS, TZ_CN, compute_forecast, resolve_location

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
CACHE_DB = BASE_DIR / "forecast_cache.db"
CACHE_TTL_SECONDS = 3600  # 1 小时缓存


def init_cache_db() -> None:
    with sqlite3.connect(CACHE_DB) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS forecast_cache (
                cache_key TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """
        )
        conn.commit()


def get_cached_forecast(cache_key: str) -> Optional[Dict[str, Any]]:
    now = int(time.time())
    with sqlite3.connect(CACHE_DB) as conn:
        row = conn.execute(
            "SELECT payload, updated_at FROM forecast_cache WHERE cache_key = ?",
            (cache_key,),
        ).fetchone()
    if row and (now - row[1]) < CACHE_TTL_SECONDS:
        data = json.loads(row[0])
        data["cached"] = True
        return data
    return None


def save_cached_forecast(cache_key: str, data: Dict[str, Any]) -> None:
    now = int(time.time())
    with sqlite3.connect(CACHE_DB) as conn:
        conn.execute(
            "INSERT OR REPLACE INTO forecast_cache (cache_key, payload, updated_at) VALUES (?, ?, ?)",
            (cache_key, json.dumps(data, ensure_ascii=False), now),
        )
        conn.commit()


class ForecastHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        ts = dt.datetime.now(TZ_CN).strftime("%H:%M:%S")
        print(f"[{ts}] {self.address_string()} - {fmt % args}")

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, path: Path, content_type: str) -> None:
        if not path.is_file():
            self.send_error(404, "File not found")
            return
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        if path in ("/", "/index.html"):
            self._send_file(STATIC_DIR / "index.html", "text/html; charset=utf-8")
            return

        if path == "/api/health":
            self._send_json(200, {"status": "ok", "time": dt.datetime.now(TZ_CN).isoformat()})
            return

        if path == "/api/presets":
            items = [
                {"key": k, "name": label, "lat": lat, "lon": lon}
                for k, (lat, lon, label) in PRESET_LOCATIONS.items()
            ]
            self._send_json(200, {"presets": items})
            return

        if path == "/api/forecast":
            city = (qs.get("city", [""])[0] or "").strip() or None
            lat_raw = qs.get("lat", [None])[0]
            lon_raw = qs.get("lon", [None])[0]
            days_raw = qs.get("days", ["3"])[0]
            nocache = qs.get("nocache", ["0"])[0] == "1"

            try:
                days = max(1, min(7, int(days_raw)))
                lat = float(lat_raw) if lat_raw not in (None, "") else None
                lon = float(lon_raw) if lon_raw not in (None, "") else None

                if lat is None or lon is None:
                    lat, lon, resolved_name = resolve_location(city or "黄山")
                else:
                    resolved_name = city or f"当前位置 ({lat:.2f}, {lon:.2f})"

                today_str = dt.datetime.now(TZ_CN).date().isoformat()
                # 按约 5km 网格聚合缓存 key，避免微小坐标抖动穿透缓存
                cache_key = f"{round(lat, 2):.2f},{round(lon, 2):.2f}|{days}|{today_str}"

                cached = None if nocache else get_cached_forecast(cache_key)
                if cached:
                    cached["location"]["name"] = resolved_name
                    self._send_json(200, cached)
                    return

                data = compute_forecast(city=resolved_name, lat=lat, lon=lon, days=days)
                data["cached"] = False
                save_cached_forecast(cache_key, data)
                self._send_json(200, data)
            except Exception as exc:
                self._send_json(400, {"error": str(exc)})
            return

        self.send_error(404, "Not found")


def main() -> None:
    parser = argparse.ArgumentParser(description="摄影气象景观预测 Web 服务")
    parser.add_argument("--host", default="0.0.0.0", help="监听地址（默认 0.0.0.0）")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")), help="监听端口（默认 8765）")
    args = parser.parse_args()

    init_cache_db()
    server = ThreadingHTTPServer((args.host, args.port), ForecastHandler)
    print(f"✨ 摄影气象景观预测服务已启动：http://{args.host}:{args.port}")
    print(f"📱 本机浏览器访问：http://127.0.0.1:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n服务已停止。")
        server.server_close()


if __name__ == "__main__":
    main()
