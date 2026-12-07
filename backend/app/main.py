"""API do JustRun.

Rodar localmente (na raiz do repositório):
    .venv/bin/uvicorn app.main:app --app-dir backend --reload
e abrir http://127.0.0.1:8000
"""

import logging

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import ProgrammingError

from app import pwa
from app.config import REPO_ROOT, get_settings
from app.routers import garmin, planos, recursos, runs, social, system, telas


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

    # Postgres sem a migration mais recente (tabela ou coluna nova que não existe): o deploy
    # chegou antes do SQL no Supabase. Responde 503 com o motivo, em vez de um 500 genérico.
    @app.exception_handler(ProgrammingError)
    async def banco_desatualizado(_req: Request, exc: ProgrammingError):
        logging.getLogger("justrun").error("Erro no banco: %s", exc.orig)
        estado = getattr(exc.orig, "sqlstate", None)
        motivo = str(exc.orig).splitlines()[0] if str(exc.orig) else type(exc.orig).__name__
        if estado in ("42P01", "42703"):  # tabela / coluna inexistente
            return JSONResponse(status_code=503, content={
                "detail": f"O banco está sem a migration mais recente ({motivo}). Rode no SQL Editor do "
                          "Supabase o último arquivo de supabase/migrations."})
        if estado == "42501":  # tabela criada sem dar acesso ao papel authenticated
            return JSONResponse(status_code=503, content={
                "detail": f"O banco recusou o acesso ({motivo}). Crie as tabelas pelo SQL Editor do Supabase, "
                          "com o arquivo da migration, para elas ganharem as permissões padrão."})
        return JSONResponse(status_code=500, content={"detail": f"Erro no banco ({estado}): {motivo}"})

    app.include_router(system.router)
    app.include_router(runs.router)
    app.include_router(recursos.router)
    app.include_router(telas.router)
    app.include_router(social.router)
    app.include_router(garmin.router)
    app.include_router(planos.router)
    app.include_router(garmin.webhooks)

    # Em desenvolvimento a própria API serve o frontend (mesma origem, sem CORS).
    # No deploy pode ser igual (um serviço só, render.yaml) ou o frontend vai para um host
    # estático, com SERVE_FRONTEND=false.
    frontend = REPO_ROOT / "frontend"
    if settings.serve_frontend and frontend.is_dir():
        # O sw.js sai com a versão e a lista recalculadas: em desenvolvimento, editar um arquivo
        # basta para o navegador instalar a versão nova (sem rodar `python -m app.cli pwa`)
        @app.get("/sw.js", include_in_schema=False)
        def service_worker():
            return Response(pwa.gerar_sw(), media_type="text/javascript", headers={"Cache-Control": "no-cache"})

        app.mount("/", StaticFiles(directory=frontend, html=True), name="frontend")

    return app


app = create_app()
