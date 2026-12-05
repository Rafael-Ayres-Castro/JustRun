"""PWA: manifest, ícones e o service worker em dia com os arquivos do frontend."""

import json
import re

from app import pwa


def test_sw_em_dia_com_o_frontend():
    atual = pwa.SW.read_text(encoding="utf-8")
    assert atual == pwa.gerar_sw(atual), "frontend mudou: rode `python -m app.cli pwa` em backend/"


def test_precache_tem_o_app_e_nada_de_fora():
    nomes = pwa.arquivos()
    for essencial in ("index.html", "js/app.js", "js/pwa.js", "css/app.css", "manifest.json",
                      "fonts/PlusJakartaSans-latin.woff2", "vendor/leaflet/leaflet.js"):
        assert essencial in nomes
    assert "sw.js" not in nomes
    assert not any(n.endswith(("LICENSE", ".txt")) for n in nomes)


def test_todo_arquivo_que_o_index_carrega_esta_no_precache():
    html = (pwa.FRONTEND / "index.html").read_text(encoding="utf-8")
    nomes = set(pwa.arquivos())
    for ref in re.findall(r'(?:href|src)="([^"#:]+)"', html):
        assert ref in nomes, ref


def test_todo_modulo_importado_esta_no_precache():
    nomes = set(pwa.arquivos())
    for js in (pwa.FRONTEND / "js").rglob("*.js"):
        for imp in re.findall(r'from "(\.[^"]+)"', js.read_text(encoding="utf-8")):
            alvo = (js.parent / imp).resolve().relative_to(pwa.FRONTEND).as_posix()
            assert alvo in nomes, f"{js.name} importa {imp}"


def test_manifest():
    m = json.loads((pwa.FRONTEND / "manifest.json").read_text(encoding="utf-8"))
    assert m["display"] == "standalone"
    assert m["lang"] == "pt-BR"
    assert m["start_url"].startswith("./")
    tamanhos = {(i["sizes"], i.get("purpose", "any")) for i in m["icons"]}
    assert ("192x192", "any") in tamanhos and ("512x512", "any") in tamanhos and ("512x512", "maskable") in tamanhos
    for i in m["icons"]:
        assert (pwa.FRONTEND / i["src"]).is_file(), i["src"]


def test_png_tem_o_tamanho_declarado():
    def tamanho(nome):
        b = (pwa.FRONTEND / nome).read_bytes()
        assert b[:8] == b"\x89PNG\r\n\x1a\n"
        return int.from_bytes(b[16:20], "big"), int.from_bytes(b[20:24], "big")

    assert tamanho("icones/apple-touch-icon.png") == (180, 180)
    assert tamanho("icones/app-192.png") == (192, 192)
    assert tamanho("icones/app-512.png") == (512, 512)
    assert tamanho("icones/app-mascaravel-512.png") == (512, 512)


def test_api_serve_o_sw_recalculado(make_client):
    c = make_client(SERVE_FRONTEND="true")
    r = c.get("/sw.js")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/javascript")
    assert r.headers["cache-control"] == "no-cache"
    assert r.text == pwa.gerar_sw()
    assert c.get("/manifest.json").json()["short_name"] == "JustRun"


def test_sem_frontend_nao_ha_sw(make_client):
    assert make_client().get("/sw.js").status_code == 404
