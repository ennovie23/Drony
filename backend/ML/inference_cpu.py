"""Bound CPU thread use after Ultralytics initializes its predictor."""
import os


def limit_threads(predictor=None):
    if predictor is not None and predictor.device.type != "cpu":
        return
    import torch
    raw = os.getenv("DRONY_CPU_THREADS", "").strip()
    maximum = min(os.cpu_count() or 1, int(raw) if raw.isdecimal() else 6)
    if maximum > 0 and torch.get_num_threads() > maximum:
        torch.set_num_threads(maximum)


def configure(model):
    if hasattr(model, "add_callback") and not getattr(model, "_drony_limit", False):
        model.add_callback("on_predict_start", limit_threads)
        model._drony_limit = True
    return model
