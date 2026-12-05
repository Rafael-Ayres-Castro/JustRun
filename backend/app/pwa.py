"""Lista de arquivos e versão do service worker (frontend/sw.js).

O sw.js guarda o app inteiro na instalação, para ele abrir sem internet. A versão e a lista
ficam entre as marcas `// <precache>` e `// </precache>` do sw.js e saem daqui:

    python -m app.cli pwa

A versão é um hash dos arquivos: qualquer mudança no frontend gera uma versão nova, e o
iPhone oferece "Atualizar". O test_pwa.py falha se o sw.js estiver desatualizado.
Em desenvolvimento (SERVE_FRONTEND=true) a API já serve o sw.js recalculado.
"""

import hashlib
import json
import re

from app.config import REPO_ROOT

FRONTEND = REPO_ROOT / "frontend"
SW = FRONTEND / "sw.js"

# Fora do cache: o próprio service worker e os textos de licença
FORA = {"sw.js", "fonts/OFL.txt", "vendor/leaflet/LICENSE"}
_BLOCO = re.compile(r"// <precache>\n.*?// </precache>\n", re.S)


def arquivos() -> list[str]:
    """Caminhos relativos a frontend/, na ordem alfabética, sem arquivos ocultos."""
    nomes = []
    for p in FRONTEND.rglob("*"):
        rel = p.relative_to(FRONTEND)
        if p.is_file() and not any(parte.startswith(".") for parte in rel.parts) and rel.as_posix() not in FORA:
            nomes.append(rel.as_posix())
    return sorted(nomes)


def versao(nomes: list[str]) -> str:
    h = hashlib.sha256()
    for nome in nomes:
        h.update(nome.encode() + b"\0" + (FRONTEND / nome).read_bytes() + b"\0")
    return h.hexdigest()[:12]


def gerar_sw(texto: str | None = None) -> str:
    """O sw.js com a versão e a lista atuais."""
    texto = SW.read_text(encoding="utf-8") if texto is None else texto
    nomes = arquivos()
    lista = "".join(f"  {json.dumps(n)},\n" for n in nomes)
    bloco = f'// <precache>\nconst VERSAO = "{versao(nomes)}";\nconst ARQUIVOS = [\n{lista}];\n// </precache>\n'
    novo, n = _BLOCO.subn(lambda _: bloco, texto)
    if n != 1:
        raise ValueError("o sw.js precisa ter um bloco // <precache> ... // </precache>")
    return novo
