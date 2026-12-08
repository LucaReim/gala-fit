"""
Reference check: run the steps of the original fitGaLa.ipynb (with x_0 started
at the spectral maximum) and compare with py/gala_web.fit_spectrum.

    python tests/reference_fit.py
"""
import sys, pathlib
import numpy as np
import pandas as pd
from scipy.optimize import curve_fit

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "py"))
from gala.models import fastGaLa                       # noqa: E402
from gala.utils import GALA_BOUNDS, GALA_P0, jacobian_nm_to_eV  # noqa: E402
from gala_web import fit_spectrum, fastGaLa_web        # noqa: E402

# 1) fastGaLa_web equals the original fastGaLa wherever the original is finite.
rng = np.random.default_rng(0)
xs = np.linspace(1.8, 3.2, 2000)
worst = 0.0
for _ in range(2000):
    p = [rng.uniform(2.0, 3.0), rng.uniform(1, 200), rng.uniform(1, 200),
         rng.uniform(1, 200), 0.0, 1.0]
    with np.errstate(all="ignore"):
        a = fastGaLa(xs, *p)
    b = fastGaLa_web(xs, *p)
    if np.all(np.isfinite(a)):
        worst = max(worst, np.max(np.abs(a - b)))
print(f"fastGaLa_web vs fastGaLa (2000 random parameter sets): max |diff| = {worst:.1e}")
assert worst < 1e-12


def notebook_fit(df):
    df = df.copy()
    df["energy"], df["intensity"] = jacobian_nm_to_eV(
        df["wavelength"].values, df["intensity"].values)
    df["intensity"] /= np.max(df["intensity"].values)
    p0 = list(GALA_P0)
    p0[0] = df["energy"].iloc[df["intensity"].argmax()]
    with np.errstate(all="ignore"):
        if not np.all(np.isfinite(fastGaLa(df["energy"].values, *p0))):
            # The original fastGaLa overflows at this start point (0 * inf).
            # Start sigma at 20 meV instead; the optimum is the same.
            print("  (original fastGaLa is NaN at the default start; notebook "
                  "fit uses sigma start = 20 meV)")
            p0[1] = 20
    popt, pcov = curve_fit(fastGaLa, df["energy"], df["intensity"],
                           p0=p0, bounds=GALA_BOUNDS)
    return popt, np.sqrt(np.diag(pcov))


files = {
    "examplePL.csv": pd.read_csv(ROOT / "data/examplePL.csv", header=0,
                                 names=["wavelength", "intensity"]),
    "examplePL_subpopulation.txt": pd.read_csv(
        ROOT / "data/examplePL_subpopulation.txt",
        names=["wavelength", "intensity"]),
}
ok = True
for name, df in files.items():
    ref, ref_err = notebook_fit(df)
    web = fit_spectrum(df["wavelength"].values, df["intensity"].values)
    rel = np.max(np.abs(np.array(web["popt"]) - ref) / np.maximum(np.abs(ref), 1e-9))  # y is ~0: compare it absolutely
    print(f"\n{name}")
    for n, v, e in zip(web["names"], ref, ref_err):
        print(f"  {n:6s} = {v:.8g} ± {e:.3g}")
    print(f"  R2 = {web['r2']:.6f}, max relative difference website vs notebook = {rel:.2e}")
    ok &= rel < 1e-6

# 2) Background correction: mean of N edge points, before the Jacobian.
from gala_web import background_correct, model_peak, MODEL_DEFAULTS  # noqa: E402
w = np.array([400., 450, 500, 550, 600])
i = np.array([1., 2, 3, 4, 5])
assert background_correct(w, i, "nm", 2, "low_nm")[1] == 1.5
assert background_correct(w, i, "nm", 2, "high_nm")[1] == 4.5
assert background_correct(1239.841984 / w, i, "eV", 2, "low_nm")[1] == 1.5   # lowest nm = highest eV
assert background_correct(1239.841984 / w, i, "eV", 2, "high_nm")[1] == 4.5
df = files["examplePL.csv"]
raw = df["intensity"].values
bgv = raw[np.argsort(df["wavelength"].values)][:10].mean()
r_bg = fit_spectrum(df["wavelength"].values, raw, background={"n_points": 10, "edge": "low_nm"})
r_ref = fit_spectrum(df["wavelength"].values, raw - bgv)
assert abs(r_bg["background"]["value"] - bgv) < 1e-9 and np.allclose(r_bg["popt"], r_ref["popt"])
print(f"\nbackground correction: OK (subtracted {bgv:.6g})")

# Linear background through both edges removes an added straight line exactly.
from gala_web import background_correct_linear  # noqa: E402
wl = df["wavelength"].values
tilt = 500 + 3.0 * (wl - wl.min())
c0, _ = background_correct_linear(wl, raw, "nm", 8, 12)
c1, _ = background_correct_linear(wl, raw + tilt, "nm", 8, 12)
assert np.allclose(c0, c1)
ev = 1239.841984 / wl
c2, _ = background_correct_linear(ev, raw, "eV", 8, 12)   # same points, eV axis
lo, hi = np.argsort(wl)[:8], np.argsort(wl)[-12:]
assert abs(np.mean(c0[lo])) < 1e-9 and abs(np.mean(c0[hi])) < 1e-9
assert abs(np.mean(c2[lo])) < 1e-9 and abs(np.mean(c2[hi])) < 1e-9
r_lin = fit_spectrum(wl, raw, background={"mode": "linear", "n_low_nm": 8, "n_high_nm": 12})
assert r_lin["background"]["mode"] == "linear"
print("linear background correction: OK")

# 3) E_max is the maximum of the fitted curve, not x_0 (they differ for w_h != w_l),
#    and the FWHM of the fitted curve.
for name, df in files.items():
    r = fit_spectrum(df["wavelength"].values, df["intensity"].values)
    e = np.linspace(min(r["energy"]), max(r["energy"]), 200001)
    brute = e[np.argmax(MODEL_DEFAULTS["GaLa"]["function"](e, *r["popt"]))]
    assert abs(brute - r["peak_energy"]) < 1e-5, (brute, r["peak_energy"])
    assert r["peak_energy_err"] is not None and r["peak_energy_err"] > 0
    print(f"{name}: E_G (x_0) = {r['popt'][0]:.5f} eV, E_max = {r['peak_energy']:.5f} "
          f"± {r['peak_energy_err']:.1e} eV")
    # FWHM from the plotted 2000-point fit grid agrees with a very fine grid.
    from gala_web import curve_fwhm  # noqa: E402
    fine = curve_fwhm(e, MODEL_DEFAULTS["GaLa"]["function"](e, *r["popt"]))[0]
    assert abs(fine - r["fwhm"]) < 1e-5 and r["fwhm_err"] > 0, (fine, r["fwhm"])
    print(f"  FWHM = {1000 * r['fwhm']:.3f} ± {1000 * r['fwhm_err']:.2f} meV")

# 4) A wrong x unit gives a clear message.
df = files["examplePL.csv"]
for unit, x in (("eV", df["wavelength"].values), ("nm", 1239.841984 / df["wavelength"].values)):
    try:
        fit_spectrum(x, df["intensity"].values, unit=unit)
        raise AssertionError("wrong unit was not detected")
    except ValueError as err:
        assert "x column of the raw file" in str(err), err
print("wrong x unit: clear error message")

print("\nPASS" if ok else "\nFAIL")
sys.exit(0 if ok else 1)
