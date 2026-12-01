"""Train direct multi-horizon forecasts from road observations in local civil time."""
from pathlib import Path
from contextlib import closing
from copy import deepcopy
from tempfile import TemporaryDirectory
import json
import sqlite3
import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler
from sklearn.neural_network import MLPRegressor
from sklearn.linear_model import Ridge

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
LAGS = 6
HORIZONS = [1, 2, 3, 4]


def serial(value):
    return np.asarray(value).tolist()


def run():
    config = json.loads((DATA / "network.json").read_text())
    frame = pd.read_csv(DATA / "observations.csv", dtype={"road": str})
    frame["time"] = pd.to_datetime(frame.time)
    frame = frame.sort_values(["road", "time"])
    if frame[["road","time","value"]].isna().any().any() or (frame.value < 0).any():
        raise ValueError("Observations need a detector, timestamp and nonnegative speed")
    if frame.duplicated(["road", "time"]).any() or not np.isfinite(frame.value).all():
        raise ValueError("Observations must be unique and finite")
    step = pd.Timedelta(minutes=config["minutes"])
    ids = [road["id"] for road in config["roads"]]
    if set(frame.road) != set(ids) or len(ids) != len(set(ids)):
        raise ValueError("Observation IDs must match the unique mapped detector IDs")
    if (frame.time != frame.time.dt.floor(f"{config['minutes']}min")).any():
        raise ValueError("Timestamps must align to the configured sampling interval")
    if frame.empty:
        raise ValueError("At least one observation is required")
    all_times = frame.time.drop_duplicates().sort_values().tolist()
    cut1, cut2 = (all_times[int(len(all_times) * x)] for x in (.7, .85))
    fixtures, series = [], {}
    thresholds = {}
    for index, road in enumerate(ids):
        rows = frame[frame.road == road].set_index("time").value
        series[road] = {t.strftime("%Y-%m-%dT%H:%M"): float(v) for t, v in rows.items()}
        if rows.empty:
            raise ValueError(f"No measurements for {road}")
        training_rows = rows[rows.index < cut1]
        if training_rows.empty:
            raise ValueError(f"No training observations for {road}")
        thresholds[road] = serial(np.quantile(training_rows, [.25, .75]))
        for t in rows.index:
            lags = [rows.get(t - k * step, np.nan) for k in range(LAGS)]
            target = [rows.get(t + h * step, np.nan) for h in HORIZONS]
            if not np.isfinite(lags + target).all():
                continue
            minute = t.hour * 60 + t.minute
            phase = 2 * np.pi * minute / 1440
            week = 2 * np.pi * t.dayofweek / 7
            features = lags + [np.sin(phase), np.cos(phase), np.sin(week), np.cos(week)] + [int(i == index) for i in range(len(ids))]
            end = t + HORIZONS[-1] * step
            split = "train" if end < cut1 else "validation" if t >= cut1 and end < cut2 else "test" if t >= cut2 else "boundary"
            fixtures.append((road, t, split, features, target))
    x = np.array([row[3] for row in fixtures])
    y = np.array([row[4] for row in fixtures])
    splits = np.array([row[2] for row in fixtures])
    for split in ("train", "validation", "test"):
        if not (splits == split).any():
            raise ValueError(f"No complete forecast windows in {split} split")
    train = splits == "train"
    sx, sy = StandardScaler().fit(x[train]), StandardScaler().fit(y[train])
    scaled = sx.transform(x)
    nets = {
        "ridge": Ridge(alpha=5),
        "neural": MLPRegressor(hidden_layer_sizes=(48, 24), max_iter=160, random_state=42, alpha=.01),
    }
    scores, weights, predictions = {}, {}, {"persistence": np.repeat(x[:, :1], 4, axis=1)}
    for key, model in nets.items():
        if key == "neural":
            validation = splits == "validation"
            best_error, best_model, stale = np.inf, None, 0
            for _ in range(160):
                model.partial_fit(scaled[train], sy.transform(y[train]))
                validation_pred = sy.inverse_transform(model.predict(scaled[validation]))
                mae = np.abs(validation_pred - y[validation]).mean()
                if mae < best_error - 0.001:
                    best_error, best_model, stale = mae, deepcopy(model), 0
                else:
                    stale += 1
                if stale == 12:
                    break
            model = best_model
        else:
            model.fit(scaled[train], sy.transform(y[train]))
        predictions[key] = np.maximum(0, sy.inverse_transform(model.predict(scaled)))
        if key == "ridge":
            weights[key] = {"W": [serial(model.coef_.T)], "b": [serial(model.intercept_)]}
        else:
            weights[key] = {"W": [serial(a) for a in model.coefs_], "b": [serial(a) for a in model.intercepts_]}
    for name, pred in predictions.items():
        scores[name] = {}
        for split in ("validation", "test"):
            err = pred[splits == split] - y[splits == split]
            scores[name][split] = {"mae": serial(np.abs(err).mean(axis=0)), "rmse": serial(np.sqrt((err**2).mean(axis=0)))}
    refs = np.array([thresholds[row[0]][1] for row in fixtures])[splits == "test", None]
    actual_slow = y[splits == "test"] < .75 * refs
    for name, pred in predictions.items():
        flagged = pred[splits == "test"] < .75 * refs
        tp = (flagged & actual_slow).sum(axis=0)
        fp = (flagged & ~actual_slow).sum(axis=0)
        fn = (~flagged & actual_slow).sum(axis=0)
        scores[name]["test"]["slow_f1"] = serial(2 * tp / np.maximum(1, 2 * tp + fp + fn))
    winners = [min(nets, key=lambda key: scores[key]["validation"]["mae"][i]) for i in range(4)]
    eligible = {road: [] for road in ids}
    for road, t, split, _, _ in fixtures:
        if split == "test":
            eligible[road].append(t.strftime("%Y-%m-%dT%H:%M"))
    if not all(eligible.values()):
        raise ValueError("Every mapped road needs at least one held-out window")
    bundle = dict(config=config, series=series, eligible=eligible, thresholds=thresholds, weights=weights,
                  xMean=serial(sx.mean_), xScale=serial(sx.scale_), yMean=serial(sy.mean_), yScale=serial(sy.scale_),
                  winners=winners, metrics=scores, count=len(frame), samples={k:int(sum(splits==k)) for k in ("train","validation","test")},
                  dates=[str(t.date()) for t in (all_times[0], cut1, cut2, all_times[-1])])
    fixture_index = next(i for i, row in enumerate(fixtures) if row[2] == "test")
    bundle["parity"] = {"road": fixtures[fixture_index][0], "time": fixtures[fixture_index][1].strftime("%Y-%m-%dT%H:%M"),
                        "expected": {k: serial(v[fixture_index]) for k, v in predictions.items()}}
    with TemporaryDirectory(dir=DATA) as staging:
        staged = Path(staging)
        (staged / "trained.json").write_text(json.dumps(bundle, separators=(",", ":"), allow_nan=False))
        with closing(sqlite3.connect(staged / "traffic.sqlite")) as db:
            frame.to_sql("observations", db, if_exists="replace", index=False)
            pd.DataFrame(config["roads"]).to_sql("roads", db, if_exists="replace", index=False)
            db.execute("CREATE UNIQUE INDEX sensor_time ON observations(road,time)")
            db.commit()
        (staged / "traffic.sqlite").replace(DATA / "traffic.sqlite")
        (staged / "trained.json").replace(DATA / "trained.json")
    for name in nets:
        j = next(i for i, row in enumerate(fixtures) if row[2] == "test")
        r, t, *_ = fixtures[j]
        print(name, r, t, predictions[name][j].round(5))
    print(json.dumps({k:v["test"]["mae"] for k,v in scores.items()}))


if __name__ == "__main__":
    run()

