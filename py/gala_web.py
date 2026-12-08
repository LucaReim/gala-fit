"""
Browser-side fitting routine for the GaLa website.

This module runs inside Pyodide (in a Web Worker). It wraps the original,
unmodified model code from https://github.com/leoluber/gala
(``gala/models.py`` and ``gala/utils.py``, copied to ``py/gala/``) and
reproduces the preprocessing and fitting steps of the ``fitGaLa.ipynb``
notebook:

0. background correction (optional, off by default), before the Jacobian
   conversion: either a constant (mean of N points at one edge) or a
   straight line through the means of both edges,
1. wavelength (nm) -> energy (eV) with the Jacobian (optional),
2. normalization to the spectral maximum (optional),
3. ``scipy.optimize.curve_fit`` with start values and bounds,
   where the start value of x_0 is set to the energy of the spectral maximum.

Note on E_G: the fit parameter x_0 (shown as E_G) is the center of the
Gaussian. With w_h != w_l the maximum of the fitted GaLa curve lies
elsewhere, so it is reported separately as ``peak_energy``.

The JavaScript side calls :func:`fit_json` with a JSON string and receives a
JSON string back, so no Python objects cross the worker boundary.

Default start values and bounds live in :data:`MODEL_DEFAULTS` below.
"""

import json
import warnings

import numpy as np
from scipy.optimize import curve_fit, OptimizeWarning
from scipy.special import erfcx

from gala.models import GaLx
from gala.utils import GALA_BOUNDS, GALA_P0, HC_EV_NM, jacobian_nm_to_eV


# =============================================================================
# Numerically safe evaluation of fastGaLa
# =============================================================================

def _gauss_times_erfcx(x, sigma, z):
    """
    exp(-x^2 / (2 sigma^2)) * erfcx(z), evaluated without 0 * inf.

    For z < -20, erfcx(z) = 2 exp(z^2) to double precision, so the product
    equals 2 exp(z^2 - x^2 / (2 sigma^2)), which we evaluate in one exp().
    Elsewhere this is exactly the expression used in gala/models.py.
    """
    a = -x**2 / (2 * sigma**2)
    with np.errstate(over="ignore", invalid="ignore", under="ignore"):
        direct = np.exp(a) * erfcx(z)
        safe = 2.0 * np.exp(a + z**2)
    return np.where(z < -20, safe, direct)


def fastGaLa_web(x, x_0, sigma, w_h, w_l, y=0, A=1):
    """
    Same closed form as ``gala.models.fastGaLa`` (identical values wherever
    the original is finite), but without the 0 * inf overflow that makes the
    original return NaN when the data reach far into the tails relative to
    sigma (e.g. examplePL_subpopulation.txt with the default sigma = 10 meV).
    tests/reference_fit.py checks that both agree.
    """
    x = np.asarray(x) * 1000
    x = x - x_0 * 1000
    L = _gauss_times_erfcx(x, sigma, (x + sigma**2 / w_l) / (np.sqrt(2) * sigma))
    R = _gauss_times_erfcx(x, sigma, (-x + sigma**2 / w_h) / (np.sqrt(2) * sigma))
    f = L + R
    if not np.all(np.isfinite(f)) or np.max(f) == 0:
        return np.full_like(x, np.nan, dtype=float)
    return A * f / np.max(f) + y


# =============================================================================
# Model registry
# =============================================================================
# To add a model later, add an entry here and the matching entry in
# js/models.js (labels and units shown in the UI).

MODEL_DEFAULTS = {
    "GaLa": {
        "function": fastGaLa_web,  # see above; same math as fastGaLa
        "names": ["x_0", "sigma", "w_h", "w_l", "y", "A"],
        "p0": list(GALA_P0),
        "lower": list(GALA_BOUNDS[0]),
        "upper": list(GALA_BOUNDS[1]),
    },
    # GaLx: same start values and bounds as GaLa, with gamma in place of w_l.
    # Note the different parameter order of GaLx(x, x_0, sigma, gamma, w_h, y, A).
    # This is an assumption; change the numbers here if needed.
    "GaLx": {
        "function": GaLx,
        "names": ["x_0", "sigma", "gamma", "w_h", "y", "A"],
        "p0": [2.4, 10, 10, 10, 0.0, 1.0],
        "lower": [0.5, 1.0, 1.0, 1.0, 0.0, 0.99],
        "upper": [3.5, 200, 200, 200, 0.00001, 1.01],
    },
}

# Parameters for which we warn when the fit ends at a bound. y and A have
# deliberately narrow bounds (they are practically fixed), so no warning there.
SHAPE_PARAMS = {"x_0", "sigma", "w_h", "w_l", "gamma"}


def defaults_json():
    """Return the default parameters of all models as JSON (for the UI)."""
    out = {}
    for key, m in MODEL_DEFAULTS.items():
        out[key] = {k: m[k] for k in ("names", "p0", "lower", "upper")}
    return json.dumps(out)


# =============================================================================
# Preprocessing
# =============================================================================

def _edge_indices(x, unit, n_points, edge):
    """Indices of the n_points raw points at the given edge."""
    n_points = int(n_points)
    if n_points < 1:
        raise ValueError("Background correction: use at least 1 edge point.")
    if n_points >= len(x):
        raise ValueError(f"Background correction: {n_points} edge points "
                         f"requested, but the spectrum has only {len(x)} points.")
    if edge not in ("low_nm", "high_nm"):
        raise ValueError(f"Unknown background edge {edge!r}.")
    # Order the points from the lowest to the highest wavelength.
    key = x if unit == "nm" else -x
    order = np.argsort(key, kind="stable")
    return order[:n_points] if edge == "low_nm" else order[-n_points:]


def background_correct(x, intensity, unit="nm", n_points=10, edge="low_nm"):
    """
    Constant background: subtract the mean intensity of ``n_points`` edge
    points from all points.

    ``edge`` = "low_nm": the points with the lowest wavelength (highest
    energy); "high_nm": the points with the highest wavelength (lowest
    energy). Works on the raw data, i.e. before the Jacobian conversion.
    Returns (corrected_intensity, background).
    """
    x = np.asarray(x, dtype=float)
    intensity = np.asarray(intensity, dtype=float)
    idx = _edge_indices(x, unit, n_points, edge)
    background = float(np.mean(intensity[idx]))
    return intensity - background, background


def background_correct_linear(x, intensity, unit="nm", n_low_nm=10,
                              n_high_nm=10):
    """
    Linear background through both edges: average n_low_nm points at the
    lowest wavelength (highest energy) and n_high_nm points at the highest
    wavelength (lowest energy), each as (mean x, mean intensity), and
    subtract the straight line through these two points from all
    intensities. Works on the raw x axis, before the Jacobian conversion.
    Returns (corrected_intensity, info) with the two edge means.
    """
    x = np.asarray(x, dtype=float)
    intensity = np.asarray(intensity, dtype=float)
    lo = _edge_indices(x, unit, n_low_nm, "low_nm")
    hi = _edge_indices(x, unit, n_high_nm, "high_nm")
    if len(np.intersect1d(lo, hi)):
        raise ValueError("Background correction: the two edges overlap. "
                         "Use fewer edge points.")
    x1, y1 = float(np.mean(x[lo])), float(np.mean(intensity[lo]))
    x2, y2 = float(np.mean(x[hi])), float(np.mean(intensity[hi]))
    slope = (y2 - y1) / (x2 - x1)
    line = y1 + slope * (x - x1)
    return intensity - line, {"low_nm_mean": y1, "high_nm_mean": y2}


def preprocess(x, intensity, unit="nm", jacobian=True, normalize=True,
               e_range=None, background=None):
    """
    Convert raw data to a normalized energy-domain spectrum.

    ``background`` is None (no correction) or a dict: mode "constant" with
    keys n_points and edge (see :func:`background_correct`), or mode
    "linear" with keys n_low_nm and n_high_nm (see
    :func:`background_correct_linear`).

    Returns (energy, intensity, in_range_mask, info). Energy is ascending.
    Normalization uses the maximum inside the fit range; info["peak_energy"]
    is the energy of that maximum (also when not normalizing).
    """
    x = np.asarray(x, dtype=float)
    intensity = np.asarray(intensity, dtype=float)
    info = {"background": None, "peak_energy": None}

    if background:
        mode = background.get("mode", "constant")
        if mode == "linear":
            intensity, edges = background_correct_linear(
                x, intensity, unit, background.get("n_low_nm", 10),
                background.get("n_high_nm", 10))
            info["background"] = {"mode": "linear", **edges}
        elif mode == "constant":
            intensity, bg = background_correct(
                x, intensity, unit, background.get("n_points", 10),
                background.get("edge", "low_nm"))
            info["background"] = {"mode": "constant", "value": bg}
        else:
            raise ValueError(f"Unknown background mode {mode!r}.")
    info["corrected"] = intensity

    if unit == "nm":
        if jacobian:
            energy, inten = jacobian_nm_to_eV(x, intensity)
        else:
            energy = (HC_EV_NM / x)[::-1]
            inten = intensity[::-1]
    else:
        energy, inten = x, intensity

    order = np.argsort(energy, kind="stable")
    energy, inten = energy[order], inten[order]

    mask = np.isfinite(energy) & np.isfinite(inten)
    if e_range is not None:
        lo, hi = e_range
        if lo is not None:
            mask &= energy >= lo
        if hi is not None:
            mask &= energy <= hi

    if np.any(mask):
        k = int(np.flatnonzero(mask)[np.argmax(inten[mask])])
        peak = inten[k]
        info["peak_energy"] = float(energy[k])
    else:
        peak = np.nan
    if normalize:
        if not np.isfinite(peak) or peak <= 0:
            raise ValueError(
                "no positive intensity in the fit range. Please check that "
                "the x column of the raw file is set to the right quantity "
                "(nm or eV) and that the fit range lies within the data.")
        inten = inten / peak
    info["scale"] = float(peak) if normalize else 1.0

    return energy, inten, mask, info


# =============================================================================
# Fitting
# =============================================================================

def _finite_or_none(v):
    v = float(v)
    return v if np.isfinite(v) else None


def model_peak(func, popt, lo, hi):
    """
    Energy of the maximum of the fitted curve func(E, *popt) in [lo, hi].

    The model functions normalize by the maximum over the points they are
    evaluated on, so the curve is always evaluated on whole grids (one call
    per grid; the position of the maximum does not depend on that scale):
    a coarse grid over [lo, hi], a fine grid around its maximum, and a
    parabola through the three highest fine-grid points.
    """
    with np.errstate(all="ignore"):
        grid = np.linspace(lo, hi, 4001)
        vals = np.asarray(func(grid, *popt), dtype=float)
        if not np.any(np.isfinite(vals)):
            return None
        k = int(np.nanargmax(vals))
        a, b = grid[max(k - 1, 0)], grid[min(k + 1, len(grid) - 1)]
        fine = np.linspace(a, b, 2001)
        fv = np.asarray(func(fine, *popt), dtype=float)
        if not np.any(np.isfinite(fv)):
            return float(grid[k])
        j = int(np.nanargmax(fv))
        if 0 < j < len(fine) - 1:
            y0, y1, y2 = fv[j - 1], fv[j], fv[j + 1]
            den = y0 - 2 * y1 + y2
            if np.isfinite(den) and den < 0:
                step = fine[1] - fine[0]
                return float(fine[j] + 0.5 * step * (y0 - y2) / den)
        return float(fine[j])


def curve_fwhm(grid, values):
    """
    Full width at half maximum of a curve sampled on an ascending grid.

    The half-maximum level is half of the curve's maximum on the grid. The two
    crossings are found by linear interpolation between neighboring grid
    points, walking outward from the maximum. Returns (fwhm, e_low, e_high)
    in grid units, or None when the curve does not fall below half maximum
    on both sides within the grid (e.g. a fit range cut inside the peak).
    """
    g = np.asarray(grid, dtype=float)
    v = np.asarray(values, dtype=float)
    if len(g) < 3 or not np.any(np.isfinite(v)):
        return None
    k = int(np.nanargmax(v))
    half = 0.5 * v[k]
    if not half > 0:
        return None
    left = np.flatnonzero(v[:k] < half)
    right = np.flatnonzero(v[k:] < half)
    if not len(left) or not len(right):
        return None
    i = left[-1]            # v[i] < half <= v[i + 1]
    j = k + right[0]        # v[j - 1] >= half > v[j]

    def cross(a, b):
        return g[a] + (half - v[a]) * (g[b] - g[a]) / (v[b] - v[a])

    lo, hi = cross(i, i + 1), cross(j - 1, j)
    return float(hi - lo), float(lo), float(hi)


def fwhm_with_error(func, popt, pcov_free, free_idx, grid):
    """
    FWHM of the fitted curve on the plotted fit grid (energy, eV), and its
    1 sigma uncertainty from the covariance of the free parameters
    (numerical gradient, as for E_max). Returns (fwhm, err, e_low, e_high);
    fwhm is None when the curve does not reach half maximum on both sides.
    """
    def width(p):
        with np.errstate(all="ignore"):
            return curve_fwhm(grid, func(grid, *p))

    res = width(popt)
    if res is None:
        return None, None, None, None
    fw, lo, hi = res
    cov = np.asarray(pcov_free, dtype=float)
    if not free_idx or not np.all(np.isfinite(cov)):
        return fw, None, lo, hi
    grad = []
    for k, i in enumerate(free_idx):
        sd = np.sqrt(abs(cov[k, k]))
        h = 0.01 * sd if sd > 0 else max(abs(popt[i]) * 1e-6, 1e-9)
        up, dn = list(popt), list(popt)
        up[i] += h
        dn[i] -= h
        wu, wd = width(up), width(dn)
        if wu is None or wd is None:
            return fw, None, lo, hi
        grad.append((wu[0] - wd[0]) / (2 * h))
    grad = np.array(grad, dtype=float)
    var = float(grad @ cov @ grad)
    return fw, (float(np.sqrt(var)) if var >= 0 and np.isfinite(var) else None), lo, hi


def model_peak_with_error(func, popt, pcov_free, free_idx, lo, hi):
    """
    Peak energy E_max of the fitted curve and its 1 sigma uncertainty,
    propagated from the covariance of the free parameters with a numerical
    gradient dE_max/dp (central differences).
    """
    peak = model_peak(func, popt, lo, hi)
    if peak is None:
        return None, None
    cov = np.asarray(pcov_free, dtype=float)
    if not free_idx or not np.all(np.isfinite(cov)):
        return peak, None
    grad = []
    for k, i in enumerate(free_idx):
        sd = np.sqrt(abs(cov[k, k]))
        h = 0.01 * sd if sd > 0 else max(abs(popt[i]) * 1e-6, 1e-9)
        up, dn = list(popt), list(popt)
        up[i] += h
        dn[i] -= h
        pu, pd = model_peak(func, up, lo, hi), model_peak(func, dn, lo, hi)
        if pu is None or pd is None:
            return peak, None
        grad.append((pu - pd) / (2 * h))
    grad = np.array(grad, dtype=float)
    var = float(grad @ cov @ grad)
    return peak, (float(np.sqrt(var)) if var >= 0 and np.isfinite(var) else None)


def curve_on_grid(func, names, popt, ref, grid):
    """
    Fitted curve evaluated on ``grid``, on the same intensity scale as on the
    fit points ``ref``.

    fastGaLa normalizes by the maximum over the points it is evaluated on,
    so evaluating it on another grid would change the amplitude slightly.
    The shape (y = 0, A = 1) is evaluated in one call on ref and grid
    together, and once on ref alone; the ratio at the same point restores
    the normalization used in the fit. Models that do not depend on the
    grid (GaLx) get a ratio of 1.
    """
    ref = np.asarray(ref, dtype=float)
    grid = np.asarray(grid, dtype=float)
    p = list(popt)
    iy, ia = names.index("y"), names.index("A")
    y, amp = p[iy], p[ia]
    p[iy], p[ia] = 0.0, 1.0
    with np.errstate(all="ignore"):
        alone = np.asarray(func(ref, *p), dtype=float)
        both = np.asarray(func(np.concatenate([ref, grid]), *p), dtype=float)
    if not np.any(np.isfinite(alone)):
        return np.full(len(grid), np.nan)
    k = int(np.nanargmax(alone))
    ratio = alone[k] / both[k] if both[k] != 0 else np.nan
    return amp * ratio * both[len(ref):] + y


def dense_energy_limits(energy, e_range):
    """
    Energy limits of the plotted fit curve: the fit range from the settings,
    limited to the data. Without a fit range, the whole data range.
    """
    lo, hi = float(np.nanmin(energy)), float(np.nanmax(energy))
    if e_range is not None:
        if e_range[0] is not None:
            lo = max(lo, float(e_range[0]))
        if e_range[1] is not None:
            hi = min(hi, float(e_range[1]))
    return lo, hi


def wavelength_view(x, unit, jacobian, normalize, e_range, info, func, names,
                    popt, e_fit, n_dense=2000):
    """
    The spectrum and the fit on a wavelength axis, for plotting in nm.

    Data: the (background-corrected) intensity per nm. For nm input these
    are the raw data; eV input is converted with the inverse Jacobian
    I(lambda) = I(E) E^2 / hc. The fit (done in eV) is mapped back with the
    inverse of the Jacobian that was applied to the data, so it overlays the
    nm data exactly. With normalization on, both are divided by the maximum
    of the nm data inside the fit range.
    """
    x = np.asarray(x, dtype=float)
    corrected = np.asarray(info["corrected"], dtype=float)
    scale = info["scale"]  # eV-domain normalization of the fitted data
    if unit == "nm":
        lam, i_lam = x, corrected
        e_of = lambda l: HC_EV_NM / l  # noqa: E731
        # fitted eV intensity -> intensity per nm
        back = (lambda l: scale * HC_EV_NM / l**2) if jacobian else \
            (lambda l: scale * np.ones_like(l))
    else:
        lam = HC_EV_NM / x
        i_lam = corrected * x**2 / HC_EV_NM
        e_of = lambda l: HC_EV_NM / l  # noqa: E731
        back = lambda l: scale * HC_EV_NM / l**2  # noqa: E731
    order = np.argsort(lam, kind="stable")
    lam, i_lam = lam[order], i_lam[order]
    energy = e_of(lam)
    mask = np.isfinite(lam) & np.isfinite(i_lam)
    if e_range is not None:
        lo, hi = e_range
        if lo is not None:
            mask &= energy >= lo
        if hi is not None:
            mask &= energy <= hi
    fit = curve_on_grid(func, names, popt, e_fit, energy) * back(lam)
    # fit curve only over the fit range (2000 points, evenly spaced in nm)
    e_lo, e_hi = dense_energy_limits(energy, e_range)
    lam_dense = np.linspace(HC_EV_NM / e_hi, HC_EV_NM / e_lo, n_dense)
    fit_dense = curve_on_grid(func, names, popt, e_fit, e_of(lam_dense)) \
        * back(lam_dense)
    norm = 1.0
    if normalize and np.any(mask):
        peak = float(np.max(i_lam[mask]))
        if peak > 0:
            norm = peak
    return {
        "wavelength": lam.tolist(),
        "intensity": (i_lam / norm).tolist(),
        "in_range": mask.tolist(),
        "fit": [_finite_or_none(v) for v in fit / norm],
        "fit_dense_wavelength": lam_dense.tolist(),
        "fit_dense": [_finite_or_none(v) for v in fit_dense / norm],
    }


UNIT_HINT = ("Please check that the x column of the raw file is set to the "
             "right quantity (nm or eV).")

# Photon energies of photoluminescence spectra lie well inside this window.
PLAUSIBLE_EV = (0.2, 10.0)


def check_energy_scale(x, unit):
    """
    Stop with a clear message when the x values, read in the chosen unit,
    give photon energies far outside any PL spectrum (typically: wavelengths
    read as eV or energies read as nm).
    """
    x = np.asarray(x, dtype=float)
    x = x[np.isfinite(x) & (x > 0)]
    if not len(x):
        raise ValueError("the x column has no positive values. " + UNIT_HINT)
    e = np.median(x) if unit == "eV" else HC_EV_NM / np.median(x)
    if not PLAUSIBLE_EV[0] <= e <= PLAUSIBLE_EV[1]:
        raise ValueError(f"read as {unit}, the x values correspond to about "
                         f"{e:.3g} eV, which is not a photoluminescence "
                         f"energy. " + UNIT_HINT)


def fit_spectrum(x, intensity, model="GaLa", unit="nm", jacobian=True,
                 normalize=True, e_range=None, params=None, auto_x0=True,
                 background=None):
    """
    Fit one spectrum. ``params`` is a list (one entry per model parameter) of
    dicts with keys p0, lower, upper, fixed. Missing entries use defaults.
    Returns a plain dict (JSON serializable).
    """
    spec = MODEL_DEFAULTS[model]
    func = spec["function"]
    names = spec["names"]
    n = len(names)

    p0 = list(spec["p0"])
    lower = list(spec["lower"])
    upper = list(spec["upper"])
    fixed = [False] * n
    if params:
        for i, p in enumerate(params[:n]):
            if p is None:
                continue
            p0[i] = float(p.get("p0", p0[i]))
            lower[i] = float(p.get("lower", lower[i]))
            upper[i] = float(p.get("upper", upper[i]))
            fixed[i] = bool(p.get("fixed", False))

    check_energy_scale(x, unit)
    energy, inten, mask, info = preprocess(x, intensity, unit, jacobian,
                                           normalize, e_range, background)
    e_fit, i_fit = energy[mask], inten[mask]
    messages = []

    n_free = n - sum(fixed)
    if len(e_fit) <= n_free:
        raise ValueError(
            f"only {len(e_fit)} data points in the fit range (at least "
            f"{n_free + 1} are needed). Please check that the x column of "
            f"the raw file is set to the right quantity (nm or eV) and that "
            f"the fit range lies within the data.")

    # Start value of x_0 at the spectral maximum (as recommended in utils.py).
    if auto_x0 and not fixed[0]:
        p0[0] = float(e_fit[np.argmax(i_fit)])

    for i in range(n):
        if fixed[i]:
            continue
        if lower[i] >= upper[i]:
            raise ValueError(f"Lower bound of {names[i]} must be smaller than "
                             f"its upper bound.")
        if not lower[i] <= p0[i] <= upper[i]:
            clipped = min(max(p0[i], lower[i]), upper[i])
            messages.append(f"Start value of {names[i]} ({p0[i]:g}) was "
                            f"outside its bounds and was set to {clipped:g}.")
            p0[i] = clipped

    free_idx = [i for i in range(n) if not fixed[i]]

    def wrapped(xx, *free):
        full = list(p0)
        for k, i in enumerate(free_idx):
            full[i] = free[k]
        return func(xx, *full)

    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always", OptimizeWarning)
        try:
            popt_free, pcov_free = curve_fit(
                wrapped, e_fit, i_fit,
                p0=[p0[i] for i in free_idx],
                bounds=([lower[i] for i in free_idx],
                        [upper[i] for i in free_idx]),
            )
        except RuntimeError as err:
            raise ValueError(f"the fit did not converge ({err}). "
                             f"{UNIT_HINT}") from None
        except ValueError as err:
            raise ValueError(f"{err} {UNIT_HINT}") from None
    for w in caught:
        if issubclass(w.category, OptimizeWarning):
            messages.append("Uncertainties could not be estimated "
                            "(covariance of the parameters is undefined).")

    popt = list(p0)
    perr = [0.0] * n
    diag = np.sqrt(np.abs(np.diag(pcov_free)))
    for k, i in enumerate(free_idx):
        popt[i] = float(popt_free[k])
        perr[i] = _finite_or_none(diag[k])

    # Curve on the full data grid with the normalization of the fit points.
    fit_at_data = curve_on_grid(func, names, popt, e_fit, energy)
    resid = i_fit - func(e_fit, *popt)
    if not np.all(np.isfinite(resid)):
        raise ValueError("The fitted model is not finite on the data.")
    ssr = float(np.sum(resid**2))
    sst = float(np.sum((i_fit - np.mean(i_fit))**2))
    dof = max(len(e_fit) - n_free, 1)

    at_bound = []
    for i in free_idx:
        span = upper[i] - lower[i]
        if names[i] in SHAPE_PARAMS and (
                popt[i] - lower[i] <= 1e-6 * span
                or upper[i] - popt[i] <= 1e-6 * span):
            at_bound.append(names[i])
            messages.append(f"{names[i]} ended at a bound "
                            f"({popt[i]:.6g}). Consider widening the bounds.")

    # Maximum of the fitted curve (differs from x_0 when w_h != w_l).
    peak_energy, peak_energy_err = model_peak_with_error(
        func, popt, pcov_free, free_idx, float(e_fit.min()), float(e_fit.max()))

    # Smooth model curve for plotting: 2000 points over the fit range only.
    e_dense = np.linspace(*dense_energy_limits(energy, e_range), 2000)

    # FWHM from the half-maximum crossings of the plotted fit curve (eV grid).
    fwhm, fwhm_err, fwhm_lo, fwhm_hi = fwhm_with_error(
        func, popt, pcov_free, free_idx, e_dense)
    if fwhm is None:
        messages.append("FWHM not determined: the fitted curve does not fall "
                        "below half maximum on both sides within the fit "
                        "range.")
    fit_dense = curve_on_grid(func, names, popt, e_fit, e_dense)
    nm_view = wavelength_view(x, unit, jacobian, normalize, e_range, info,
                              func, names, popt, e_fit)

    return {
        "model": model,
        "names": names,
        "popt": popt,
        "perr": perr,
        "fixed": fixed,
        "p0_used": p0,
        "lower": lower,
        "upper": upper,
        "r2": _finite_or_none(1 - ssr / sst) if sst > 0 else None,
        "rms": float(np.sqrt(ssr / len(e_fit))),
        "red_chi2": ssr / dof,
        "n_points": int(len(e_fit)),
        "n_free": n_free,
        "at_bound": at_bound,
        "peak_energy": peak_energy,
        "peak_energy_err": peak_energy_err,
        "fwhm": fwhm,            # eV
        "fwhm_err": fwhm_err,    # eV
        "fwhm_energy": None if fwhm is None else [fwhm_lo, fwhm_hi],
        "norm_peak_energy": info["peak_energy"],
        "background": info["background"],
        "normalized": bool(normalize),
        "messages": messages,
        "energy": energy.tolist(),
        "intensity": inten.tolist(),
        "in_range": mask.tolist(),
        "fit": [_finite_or_none(v) for v in fit_at_data],
        "fit_dense_energy": e_dense.tolist(),
        "fit_dense": [_finite_or_none(v) for v in fit_dense],
        "nm": nm_view,
    }


def fit_json(request_json):
    """JSON in, JSON out wrapper used by the Web Worker."""
    req = json.loads(request_json)
    try:
        res = fit_spectrum(
            req["x"], req["y"],
            model=req.get("model", "GaLa"),
            unit=req.get("unit", "nm"),
            jacobian=req.get("jacobian", True),
            normalize=req.get("normalize", True),
            e_range=req.get("range"),
            params=req.get("params"),
            auto_x0=req.get("auto_x0", True),
            background=req.get("background"),
        )
        return json.dumps({"ok": True, "result": res})
    except Exception as err:  # reported to the user as a readable message
        return json.dumps({"ok": False, "error": str(err)})
