"""API do JustRun.

Rodar localmente (na raiz do repositório):
    .venv/bin/uvicorn app.main:app --app-dir backend --reload
e abrir http://127.0.0.1:8000
"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import REPO_ROOT, get_settings
from app.routers import garmin, recursos, runs, system, telas


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="JustRun API", version="0.1.0")

    if settings.cors_origin_list:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origin_list,
            allow_methods=["*"],
            allow_headers=["Authorization", "Content-Type", "X-Timezone"],
        )

    app.include_router(system.router)
    app.include_router(runs.router)
    app.include_router(recursos.router)
    app.include_router(telas.router)
    app.include_router(garmin.router)
    app.include_router(garmin.webhooks)

    # Em desenvolvimento a própria API serve o frontend (mesma origem, sem CORS).
    # Em produção o frontend vai para um host estático e SERVE_FRONTEND=false.
    frontend = REPO_ROOT / "frontend"
    if settings.serve_frontend and frontend.is_dir():
        app.mount("/", StaticFiles(directory=frontend, html=True), name="frontend")

    return app


app = create_app()
