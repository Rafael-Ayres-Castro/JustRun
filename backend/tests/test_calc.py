"""Cálculos puros: geo, ritmo, parciais, melhor trecho, Riegel, zonas, comparação e agregados."""

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from app.calc import agregados as ag
from app.calc import geo
from app.calc import metricas as m

SP = ZoneInfo("America/Sao_Paulo")


# ---------------------------------------------------------------- geo

def test_haversine_um_grau_de_latitude():
    assert geo.haversine((0, 0), (1, 0)) == pytest.approx(111_195, rel=1e-3)


def test_polyline_exemplo_do_google():
    pts = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
    s = "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
    assert geo.encode_polyline(pts) == s
    assert geo.decode_polyline(s) == pts


def test_simplificar_tira_pontos_colineares_e_mantem_a_quina():
    reta = [(0, i * 0.0001) for i in range(50)]
    quina = reta + [(i * 0.0001, 49 * 0.0001) for i in range(1, 50)]
    s = geo.simplificar(quina, 2)
    assert s[0] == quina[0] and s[-1] == quina[-1]
    assert (0, 49 * 0.0001) in s
    assert len(s) == 3


# ---------------------------------------------------------------- ritmo e parciais

def test_ritmo():
    assert m.ritmo(8210, 2398) == pytest.approx(292.08, abs=0.01)
    assert m.ritmo(0, 100) is None
    assert m.ritmo(1000, None) is None


def _trecho_reto(metros_por_s: float, segundos: int, t0: float = 0, lon0: float = 0.0):
    # ao longo do equador, 1 grau de longitude ≈ 111,195 km
    grau = 111_195.0
    return [(0.0, lon0 + metros_por_s * s / grau, t0 + s) for s in range(segundos + 1)]


def test_parciais_de_corrida_constante():
    serie = m.serie_de_trechos([_trecho_reto(1000 / 300, 1500)])  # 5'00"/km por 25 min
    ps = m.parciais_de_serie(serie)
    assert [p["split_index"] for p in ps] == [1, 2, 3, 4, 5]
    for p in ps:
        assert p["distance_m"] == pytest.approx(1000, abs=0.1)
        assert p["duration_s"] == pytest.approx(300, abs=0.5)


def test_parcial_final_fracionada_e_minimo():
    serie = [(0, 0), (1000, 300), (1400, 420)]
    ps = m.parciais_de_serie(serie)
    assert ps[-1]["distance_m"] == pytest.approx(400)
    assert ps[-1]["duration_s"] == pytest.approx(120)
    assert len(m.parciais_de_serie([(0, 0), (1030, 309)])) == 1  # sobra de 30 m não vira parcial


def test_pausa_nao_soma_distancia_entre_trechos():
    a = _trecho_reto(3, 100)
    b = _trecho_reto(3, 100, t0=101, lon0=0.01)  # ~1,1 km adiante, depois da pausa
    serie = m.serie_de_trechos([a, b])
    assert serie[-1][0] == pytest.approx(600, abs=2)
    assert serie[-1][1] == 201


def test_salto_de_gps_e_descartado():
    pts = _trecho_reto(3, 10)
    pts.insert(5, (0.01, 0.0, 4.5))  # pulo de 1 km em meio segundo
    assert len(m.filtrar_saltos(pts)) == 11


# ---------------------------------------------------------------- melhor trecho e Riegel

def test_melhor_trecho_acha_os_km_mais_rapidos_seguidos():
    ps = [{"distance_m": 1000, "duration_s": t} for t in (320, 300, 290, 280, 310)]
    assert m.melhor_trecho(ps, 1000) == pytest.approx(280)
    assert m.melhor_trecho(ps, 2000) == pytest.approx(570)
    assert m.melhor_trecho(ps, 5000) == pytest.approx(1500)
    assert m.melhor_trecho(ps, 6000) is None


def test_melhor_trecho_meio_km_entre_parciais():
    ps = [{"distance_m": 1000, "duration_s": 400}, {"distance_m": 1000, "duration_s": 200},
          {"distance_m": 1000, "duration_s": 400}]
    # o melhor 1,5 km: 1 km de 200 s + meio km de 200 s
    assert m.melhor_trecho(ps, 1500) == pytest.approx(400)


def test_corrida_sem_parciais_vale_como_um_trecho():
    ps = m.parciais_ou_inteira({"distance_m": 10000, "duration_s": 3000}, [])
    assert m.melhor_trecho(ps, 5000) == pytest.approx(1500)


def test_riegel_e_previsao():
    assert m.riegel(1200, 5000, 10000) == pytest.approx(2501.97, abs=0.1)
    # tiros de 1 km não entram; fica a melhor previsão entre 5 e 10 km
    p = m.prever({1000: 200, 5000: 1300, 10000: 2800}, m.MEIA_M)
    assert p == pytest.approx(min(m.riegel(1300, 5000, m.MEIA_M), m.riegel(2800, 10000, m.MEIA_M)))
    assert m.prever({1000: 200}, m.MEIA_M) is None


# ---------------------------------------------------------------- zonas

def test_zonas_batem_com_o_design_para_fc_max_186():
    z = m.limites_zonas(186)
    assert [x["faixa"] for x in z] == ["<130", "130–145", "146–156", "157–167", "168+"]
    assert m.zona_de(129, z) == 0 and m.zona_de(130, z) == 1 and m.zona_de(200, z) == 4


def test_tempo_em_zonas():
    z = m.limites_zonas(186)
    amostras = [(0, 120), (60, 150), (180, 170), (240, 170)]
    assert m.tempo_em_zonas(amostras, z) == [60, 0, 120, 0, 60]


# ---------------------------------------------------------------- comparação

def _run(i, tipo, km, pace, dias, hr=None):
    return {"id": i, "run_type": tipo, "distance_m": km * 1000, "avg_pace_s_per_km": pace,
            "avg_hr": hr, "started_at": datetime(2026, 12, 1, tzinfo=timezone.utc) - timedelta(days=dias)}


def test_treino_parecido_prefere_distancia_parecida():
    atual = _run("a", "tempo", 8, 290, 0, 158)
    anteriores = [_run("b", "tempo", 4, 280, 2), _run("c", "tempo", 8.5, 298, 9, 161), _run("d", "recovery", 8, 330, 1)]
    p = m.treino_parecido(atual, anteriores)
    assert p["id"] == "c"
    c = m.comparar(atual, p)
    assert c["ritmo_s"] == 8 and c["fc"] == 3


def test_treino_parecido_cai_no_mesmo_tipo():
    atual = _run("a", "tempo", 8, 290, 0)
    assert m.treino_parecido(atual, [_run("b", "tempo", 3, 280, 2)])["id"] == "b"
    assert m.treino_parecido(atual, [_run("d", "recovery", 8, 330, 1)]) is None


# ---------------------------------------------------------------- agregados

def test_semana_comeca_na_segunda_no_fuso_do_usuario():
    # domingo 23h30 em São Paulo já é segunda em UTC
    r = {"started_at": datetime(2026, 12, 7, 2, 30, tzinfo=timezone.utc), "distance_m": 5000, "duration_s": 1500}
    assert ag.dia_local(r["started_at"], SP) == date(2026, 12, 6)
    semanas = ag.agrupar_semanas([r], SP)
    assert semanas[0]["inicio"] == date(2026, 11, 30)


def test_totais():
    t = ag.totais([{"distance_m": 5000, "duration_s": 1500}, {"distance_m": 5000, "duration_s": 1500}])
    assert t == {"distance_m": 10000, "treinos": 2, "duration_s": 3000, "pace": 300}
    assert ag.totais([])["pace"] is None


def test_baldes():
    b3 = ag.baldes("3M", date(2026, 12, 5))
    assert len(b3) == 12 and b3[-1][0] == date(2026, 11, 30) and b3[-1][2] == "dez"
    b6 = ag.baldes("6M", date(2026, 12, 5))
    assert [x[2] for x in b6] == ["jul", "ago", "set", "out", "nov", "dez"]
    b12 = ag.baldes("1A", date(2026, 12, 5))
    assert b12[0][0] == date(2026, 1, 1) and b12[0][2] == "j"


def test_ritmo_do_balde_vazio_repete_o_anterior_e_ignora_velocidade():
    runs = [
        {"started_at": datetime(2026, 7, 10, 9, tzinfo=timezone.utc), "distance_m": 10000, "duration_s": 3000, "run_type": "recovery"},
        {"started_at": datetime(2026, 7, 12, 9, tzinfo=timezone.utc), "distance_m": 8000, "duration_s": 1600, "run_type": "velocidade"},
    ]
    pts = ag.volume_e_ritmo(runs, ag.baldes("6M", date(2026, 12, 5)), SP)
    assert pts[0]["km"] == 18 and pts[0]["ritmo"] == 300
    assert pts[1]["km"] == 0 and pts[1]["ritmo"] == 300


def test_projecao_desacelera():
    p = ag.projetar([6750, 6610, 6520, 6425, 6330, 6246])
    assert len(p) == 6
    ganhos = [a - b for a, b in zip([6246] + p, p)]
    assert all(g > 0 for g in ganhos)
    assert all(g2 < g1 for g1, g2 in zip(ganhos, ganhos[1:]))


def test_progresso_e_prazo():
    assert ag.progresso(7118, 6246, 6000) == pytest.approx((7118 - 6246) / 1118)
    assert ag.progresso(7118, 5900, 6000) == 1
    assert ag.progresso(None, 6246, 6000) == 0
    assert ag.prazo_rotulo(date(2027, 6, 30)) == "meados de 2027"
    assert ag.prazo_rotulo(date(2027, 2, 1)) == "início de 2027"
