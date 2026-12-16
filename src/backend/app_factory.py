"""Flask application factory with clean JSON error handling."""

from __future__ import annotations

from flask import Flask, jsonify

import config
from src.backend.routes_admin import admin_bp
from src.backend.routes_user import user_bp
from src.backend.services import DataManager, ModelManager


def create_app() -> Flask:
    """Khởi tạo ứng dụng Flask, nạp các dịch vụ quản lý mô hình/dữ liệu và đăng ký routes."""
    app = Flask(
        __name__,
        template_folder=str(config.BASE_DIR / "templates"),
        static_folder=str(config.BASE_DIR / "static"),
    )
    # Giữ nguyên ký tự tiếng Việt UTF-8 trong JSON trả về thay vì mã hóa \uXXXX
    app.config["JSON_AS_ASCII"] = False

    # Gắn ModelManager và DataManager vào app.extensions để mọi route dùng chung (singleton)
    app.extensions["model_manager"] = ModelManager()
    app.extensions["data_manager"] = DataManager()

    # Đăng ký nhóm API cho người dùng (Chatbot) và Admin (Quản trị)
    app.register_blueprint(user_bp)
    app.register_blueprint(admin_bp)

    @app.errorhandler(400)
    def handle_400(err):
        return jsonify({"error": "Yêu cầu không hợp lệ.", "detail": str(err)}), 400

    @app.errorhandler(404)
    def handle_404(err):
        return jsonify({"error": "Không tìm thấy tài nguyên yêu cầu."}), 404

    @app.errorhandler(405)
    def handle_405(err):
        return jsonify({"error": "Phương thức HTTP không được hỗ trợ."}), 405

    @app.errorhandler(500)
    def handle_500(err):
        return jsonify({"error": "Lỗi máy chủ nội bộ.", "detail": str(err)}), 500

    return app
