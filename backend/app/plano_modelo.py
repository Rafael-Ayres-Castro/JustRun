"""Modelos de plano de prova: funções puras, sem banco.

Por enquanto há um modelo, "meia_27": a planilha "Plano Meia Maratona 1h30" (27 semanas,
4 treinos por semana). Todos os ritmos derivam do ritmo de prova (tempo alvo ÷ distância),
como na aba Configuração da planilha: cada treino guarda só o deslocamento sobre ele.
Um plano gerado por IA no futuro deve sair neste mesmo formato (ver `gerar`).
"""

import math
from datetime import date, timedelta

MEIA_M = 21097.5

# Dia de cada treino a partir da segunda-feira da semana
TER, QUA, SEX, DOM = 1, 2, 4, 6

# (semana, fase, tipo da semana,
#  terça km, quarta (texto, km, deslocamento do tiro), sexta (texto, km, desl.),
#  domingo (texto, km, desl.), observação)
# Deslocamentos em segundos sobre o ritmo de prova. Quarta "máximo" = teste sem ritmo;
# domingo None na semana 12 = ritmo de 10K equivalente.
SEMANAS_MEIA = (
    (1, "Base", "Teste", 5, ("TESTE 5K: aquecer 2 km, 5 km no máximo, soltar 1 km", 8, "maximo"),
     ("20 min contínuos em pace de tempo", 7, 30), ("Longão leve", 14, 85),
     "Semana do teste de 5K: o resultado vem do Garmin e aparece na tela da prova"),
    (2, "Base", "Normal", 5, ("8×20 s em subida + 6×400 m", 7, -8),
     ("20 min contínuos em pace de tempo", 7, 30), ("Longão leve", 15, 85), None),
    (3, "Base", "Normal", 6, ("8×400 m (1 min de trote entre os tiros)", 8, -8),
     ("25 min contínuos em pace de tempo", 8, 28), ("Longão leve", 16, 85), "Semana do Natal: pode trocar os dias"),
    (4, "Base", "Descarga", 5, ("6×400 m", 6, -8),
     ("15 min em pace de tempo", 6, 30), ("Longão leve", 12, 85), "Descarga"),
    (5, "Base", "Normal", 6, ("10×400 m", 8.5, -10),
     ("3×10 min em pace de tempo (2 min de trote)", 9, 25), ("Longão leve", 16, 82), None),
    (6, "Base", "Normal", 6, ("6×800 m (2 min de trote)", 9, -12),
     ("30 min contínuos em pace de tempo", 9, 25), ("Longão leve", 17, 82), None),
    (7, "Construção", "Normal", 6, ("6×800 m (2 min de trote)", 9, -14),
     ("3×10 min em pace de tempo", 9, 20), ("Longão leve + últimos 3 km em pace de tempo", 17, 80), None),
    (8, "Construção", "Descarga", 5, ("5×800 m", 8, -14),
     ("20 min em pace de tempo", 7, 20), ("Longão leve", 14, 80), "Descarga"),
    (9, "Construção", "Normal", 7, ("5×1000 m (2 min de trote)", 9.5, -14),
     ("3×12 min em pace de tempo", 10, 18), ("Longão leve + últimos 3 km em pace de tempo", 18, 80),
     "Carnaval (8–9/fev): ajuste os dias se precisar"),
    (10, "Construção", "Normal", 7, ("6×1000 m", 10.5, -14),
     ("30 min contínuos em pace de tempo", 10, 18), ("Longão leve", 19, 78), None),
    (11, "Construção", "Normal", 7, ("5×1000 m", 10, -16),
     ("2×15 min em pace de tempo (3 min de trote)", 10, 15),
     ("Longão leve + últimos 4 km em pace de tempo", 20, 78), None),
    (12, "Construção", "Teste", 6, ("6×400 m soltos", 7, -16),
     ("15 min em pace de tempo", 6, 15), ("TESTE 10K: aquecer 2 km, 10 km forte, soltar 1 km", 13, None),
     "Descarga + teste de 10K: a meta do 10K está na tela da prova"),
    (13, "Construção", "Normal", 7, ("5×1200 m (2 min de trote)", 10.5, -14),
     ("35 min contínuos em pace de tempo", 11, 12), ("Longão leve", 20, 78), None),
    (14, "Construção", "Normal", 7, ("6×1000 m", 11, -15),
     ("3×15 min em pace de tempo", 12, 10), ("Longão leve + últimos 4 km em pace de tempo", 20, 76), None),
    (15, "Específica", "Normal", 7, ("4×1600 m (3 min de trote)", 11, -10),
     ("8 km em pace de prova", 12, 3), ("Longão leve com 2×4 km em pace de prova", 20, 76), None),
    (16, "Específica", "Descarga", 6, ("5×1000 m", 9, -15),
     ("6 km em pace de prova", 9, 3), ("Longão leve", 15, 78), "Descarga"),
    (17, "Específica", "Normal", 8, ("4×1600 m", 11.5, -10),
     ("9 km em pace de prova", 13, 2), ("Longão leve com 2×5 km em pace de prova", 21, 75), None),
    (18, "Específica", "Normal", 8, ("3×2 km (3 min de trote)", 11.5, -6),
     ("10 km em pace de prova", 14, 1), ("Longão leve", 21, 75), None),
    (19, "Específica", "Normal", 7, ("5×1600 m", 12.5, -10),
     ("10 km em pace de prova", 14, 0), ("Longão leve com 3×5 km em pace de prova", 22, 75), "Semana de pico"),
    (20, "Específica", "Descarga", 6, ("6×800 m", 9, -14),
     ("6 km em pace de prova", 9, 0), ("Longão leve", 16, 78), "Descarga"),
    (21, "Específica", "Teste", 7, ("4×1000 m", 9, -14),
     ("5 km em pace de prova", 8, 0),
     ("PROVA-TESTE 15K (ou 15 km forte): aquecer 2 km + 15 km + 1 km", 18, -3),
     "Simulado: teste roupa, tênis, gel e café da manhã"),
    (22, "Específica", "Normal", 7, ("3×2 km", 11.5, -6),
     ("12 km em pace de prova", 15, 0), ("Longão leve com 2×6 km em pace de prova", 21, 75), None),
    (23, "Específica", "Normal", 8, ("4×1600 m", 11.5, -10),
     ("10 km em pace de prova", 14, 0), ("Longão leve com 8 km contínuos em pace de prova", 20, 75),
     "Último treino longo pesado"),
    (24, "Específica", "Normal", 7, ("3×2 km", 11, -6),
     ("8 km em pace de prova", 12, 0), ("Longão leve", 18, 76), None),
    (25, "Polimento", "Polimento", 6, ("5×1000 m", 9, -12),
     ("6 km em pace de prova", 9, 0), ("Longão leve", 14, 78), "Volume cai, intensidade mantém"),
    (26, "Polimento", "Polimento", 5, ("6×400 m", 7, -12),
     ("5 km em pace de prova", 8, 0), ("Longão leve", 12, 80), None),
    (27, "Polimento", "Prova", 5, ("4×400 m + 4 acelerações de 20 s", 6, -10),
     ("3 km soltos + 3×1 min em pace de prova", 5, 0), ("MEIA MARATONA", 21.1, 0),
     "Saia no pace alvo, sem empolgação no km 1–5"),
)

RECOVERY_S = 95

# Os testes do plano: o resultado vem da corrida do dia (melhor trecho da distância)
TESTES_MEIA = {
    "5k": {"semana": 1, "dia": QUA, "distancia_m": 5000.0, "nome": "Teste 5K"},
    "10k": {"semana": 12, "dia": DOM, "distancia_m": 10000.0, "nome": "Teste 10K"},
    "15k": {"semana": 21, "dia": DOM, "distancia_m": 15000.0, "nome": "Prova-teste 15K"},
}

ZONAS = (
    {"chave": "recovery", "nome": "Recovery", "onde": "Terça", "de": 95, "ate": 130,
     "sensacao": "Conversa fácil. Nunca acelerar"},
    {"chave": "longao", "nome": "Longão leve", "onde": "Domingo", "de": 75, "ate": 85,
     "sensacao": "Confortável, frases inteiras"},
    {"chave": "tempo", "nome": "Tempo / limiar", "onde": "Sexta (base e construção)", "de": 10, "ate": 30,
     "sensacao": "Confortavelmente difícil, frases curtas"},
    {"chave": "prova", "nome": "Pace de prova", "onde": "Sexta e blocos do longão (fase específica)",
     "de": 0, "ate": 3, "sensacao": "Controlado, ritmo da meia"},
    {"chave": "tiros", "nome": "Intervalados", "onde": "Quarta", "de": -16, "ate": -6,
     "sensacao": "Forte, poucas palavras"},
)

REGRAS = (
    "Se o teste de 5K ou 10K prever algo acima do tempo alvo, mude o tempo alvo (ex.: 1:33:00). "
    "Todos os ritmos do plano se ajustam sozinhos.",
    "Recovery e longão leve: o ritmo é um limite. Mais lento é ok, mais rápido não.",
    "Quarta: o ritmo é o de cada tiro. Entre os tiros, trote ou caminhada leve (≈ metade do tempo do tiro).",
    "Sexta e quarta: a distância inclui ~2 km de aquecimento e ~1 km de desaquecimento.",
    "Semanas de descarga (a cada 4) são de propósito: não compense correndo mais.",
    "Dor que piora durante a corrida, ou que dura mais de 2 dias, é motivo para parar e trocar o treino por descanso.",
)

MODELOS = {
    "meia_27": {"nome": "Meia maratona", "semanas": 27, "distancia_m": MEIA_M,
                "descricao": "4 treinos por semana: recovery, tiros, tempo run e longão."},
}


# ---------------------------------------------------------------- ritmos

def ritmo_prova(target_time_s: float, distancia_m: float = MEIA_M) -> float:
    """Ritmo alvo de prova em s/km (a célula da qual todos os ritmos derivam)."""
    return target_time_s / (distancia_m / 1000)


def ritmo_10k(ritmo_prova_s: float, distancia_m: float = MEIA_M) -> float:
    """Ritmo de 10 km equivalente ao tempo alvo (Riegel invertido: P · (10 / D)^0,06)."""
    return ritmo_prova_s * (10 / (distancia_m / 1000)) ** 0.06


def faixa(pace_kind: str | None, offset_s: float | None, ritmo_prova_s: float,
          distancia_m: float = MEIA_M) -> tuple[float | None, float | None]:
    """(target_pace_min_s, target_pace_max_s) de um treino do plano.

    limite: só o mínimo (o mais rápido permitido); alvo e tiro: o próprio ritmo nos dois;
    máximo: sem ritmo; ritmo_10k: o de 10 km equivalente.
    """
    if pace_kind == "maximo" or pace_kind is None:
        return None, None
    if pace_kind == "ritmo_10k":
        r = round(ritmo_10k(ritmo_prova_s, distancia_m), 1)
        return r, r
    if offset_s is None:
        return None, None
    r = round(ritmo_prova_s + offset_s, 1)
    return (r, None) if pace_kind == "limite" else (r, r)


def riegel(tempo_s: float, de_m: float, para_m: float) -> float:
    return tempo_s * (para_m / de_m) ** 1.06


def arredondar_meta(previsao_s: float, passo: int = 30) -> int:
    """Tempo alvo sugerido: a previsão arredondada para cima, de 30 em 30 s."""
    return int(math.ceil(previsao_s / passo) * passo)


def inicio_do_plano(race_date: date, semanas: int = 27) -> date:
    """Segunda-feira da semana 1: a prova é o domingo da última semana."""
    return race_date - timedelta(days=7 * (semanas - 1) + 6)


# ---------------------------------------------------------------- geração

def _titulo_sexta(texto: str) -> str:
    return "Ritmo de prova" if "pace de prova" in texto else "Tempo run"


def gerar(modelo: str, race_date: date, target_time_s: int) -> dict:
    """Plano completo a partir do modelo: configuração + lista de treinos.

    Cada treino: dia (date), plan_week, run_type, title, target_distance_m, notes,
    pace_kind, pace_offset_s. Os ritmos (min/max) são calculados por quem grava, com `faixa`.
    """
    if modelo not in MODELOS:
        raise ValueError(f"modelo desconhecido: {modelo}")
    inicio = inicio_do_plano(race_date)
    semanas, treinos = [], []
    for n, fase, tipo, ter_km, qua, sex, dom, obs in SEMANAS_MEIA:
        seg = inicio + timedelta(weeks=n - 1)
        semanas.append({"n": n, "fase": fase, "tipo": tipo, "obs": obs,
                        "km": ter_km + qua[1] + sex[1] + dom[1]})

        # test_key: o teste do plano que o treino é (os testes não têm um tipo próprio)
        def treino(dia, run_type, title, km, notes, kind, offset, teste=None):
            treinos.append({"dia": seg + timedelta(days=dia), "plan_week": n, "run_type": run_type,
                            "title": title, "target_distance_m": km * 1000, "notes": notes,
                            "pace_kind": kind, "pace_offset_s": offset, "test_key": teste})

        treino(TER, "recovery", "Recovery", ter_km, "Trote leve, conversa fácil", "limite", RECOVERY_S)
        texto, km, off = qua
        if off == "maximo":
            treino(QUA, "velocidade", "Teste 5K", km, texto, "maximo", None, "5k")
        else:
            treino(QUA, "velocidade", "Velocidade", km, texto, "tiro", off)
        texto, km, off = sex
        treino(SEX, "tempo", _titulo_sexta(texto), km, texto, "alvo", off)
        texto, km, off = dom
        if n == 12:
            treino(DOM, "tempo", "Teste 10K", km, texto, "ritmo_10k", None, "10k")
        elif n == 21:
            treino(DOM, "tempo", "Prova-teste 15K", km, texto, "alvo", off, "15k")
        elif n == 27:
            treino(DOM, "tempo", "Meia maratona", km, "Dia da prova", "alvo", off, "prova")
        else:
            treino(DOM, "longao", "Longão", km, texto, "limite", off)
    return {
        "title": "Meia maratona", "template": modelo, "race_distance_m": MEIA_M,
        "target_time_s": int(target_time_s), "start_date": inicio, "race_date": race_date,
        "weeks": semanas,
        "tests": {k: {"semana": v["semana"], "distancia_m": v["distancia_m"], "nome": v["nome"], "tempo_s": None}
                  for k, v in TESTES_MEIA.items()},
        "treinos": treinos,
    }


def zona(p: dict) -> str | None:
    """A zona de ritmo de um treino do plano (para a sensação esperada)."""
    t, off, kind = p["run_type"], p.get("pace_offset_s"), p.get("pace_kind")
    if p.get("test_key"):  # teste: no ritmo de prova (15K, a prova) ou no máximo (sem zona)
        return "prova" if kind == "alvo" else None
    if t == "recovery":
        return "recovery"
    if t == "longao":
        return "longao"
    if t == "velocidade":
        return "tiros"
    if t == "tempo":
        return "prova" if off is not None and off <= 3 else "tempo"
    return None
