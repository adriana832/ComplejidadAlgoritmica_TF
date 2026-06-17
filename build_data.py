# =============================================================================
#  build_data.py
#  Descarga el dataset desde Kaggle y regenera  graph_data.js  para la web.
#
#  Uso:
#     pip install "kagglehub[pandas-datasets]" pandas
#     python build_data.py
#
#  Requiere credenciales de Kaggle (~/.kaggle/kaggle.json o variables
#  KAGGLE_USERNAME / KAGGLE_KEY). Genera un graph_data.js idéntico en formato
#  al que consume app.js:  window.FLIGHT_DATA = {airports:[...], edges:[...]}
# =============================================================================
import json
import pandas as pd

DATASET   = "adriana14852/airports-distances-and-others"
FILE_PATH = "complete_airport_flight_network_dataset.csv"  # ajusta si el archivo tiene otro nombre

def load_from_kaggle():
    import kagglehub
    from kagglehub import KaggleDatasetAdapter
    print("Descargando dataset desde Kaggle…")
    df = kagglehub.load_dataset(KaggleDatasetAdapter.PANDAS, DATASET, FILE_PATH)
    print("First 5 records:", df.head())
    return df

def pick(row, *names):
    """Devuelve el primer valor no nulo entre varias posibles columnas."""
    for n in names:
        v = row.get(n)
        if v is not None and not pd.isna(v):
            return v
    return None

def build(df):
    # ---- Aeropuertos (dedup por id, con coordenadas reales) ----
    ap = {}
    def add(_id, code, city, country, lat, lng):
        if _id is None or pd.isna(_id): return
        _id = int(_id)
        if _id not in ap and lat is not None and lng is not None:
            ap[_id] = [_id, str(code), str(city), str(country),
                       round(float(lat), 3), round(float(lng), 3)]

    for _, r in df.iterrows():
        add(r.get('origin_airport_id'),
            pick(r, 'origin_airport_code_x', 'origin_airport_code', 'origin_airport_code_y'),
            pick(r, 'origin_city_x', 'origin_city', 'origin_city_y'),
            pick(r, 'origin_country_x', 'origin_country', 'origin_country_y'),
            pick(r, 'origin_latitude'), pick(r, 'origin_longitude'))
        add(r.get('destination_airport_id'),
            pick(r, 'destination_airport_code_x', 'destination_airport_code', 'destination_airport_code_y'),
            pick(r, 'destination_city_x', 'destination_city', 'destination_city_y'),
            pick(r, 'destination_country_x', 'destination_country', 'destination_country_y'),
            pick(r, 'destination_latitude'), pick(r, 'destination_longitude'))

    # ---- Aristas no dirigidas (una por par, con distancia en km) ----
    seen = {}
    for _, r in df.iterrows():
        u, v = int(r['origin_airport_id']), int(r['destination_airport_id'])
        if u == v: continue
        key = (min(u, v), max(u, v))
        if key not in seen:
            seen[key] = round(float(r['distance_km']), 1)

    airports = list(ap.values())
    edges    = [[u, v, d] for (u, v), d in seen.items()]
    return {"airports": airports, "edges": edges}

def write_js(data, path="graph_data.js"):
    s = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    with open(path, "w", encoding="utf-8") as f:
        f.write("window.FLIGHT_DATA=" + s + ";")
    print(f"OK  ->  {path}  ({len(data['airports'])} aeropuertos, {len(data['edges'])} rutas)")

if __name__ == "__main__":
    df = load_from_kaggle()
    write_js(build(df))