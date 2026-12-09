# GaLa Lineshape Fitting (website)

A static website that fits photoluminescence (PL) spectra of semiconductor nanocrystals with the
**GaLa lineshape** (a Gaussian convolved with an asymmetric Laplace tail function). It replaces the
Jupyter notebook of [leoluber/gala](https://github.com/leoluber/gala): drop in a file, get a fit in seconds,
no Python installation needed. All computation runs in the browser; data never leaves the user's computer.

Website developed by Luca Reim.

If you use GaLa, please cite:

> L. Luber, L. Reim, D. Benedikt, A. Singldinger, A. S. Urban, *Photoluminescence as a Quantitative Probe of
> Semiconductor Nanocrystals*, Nano Lett. 2026. https://doi.org/10.1021/acs.nanolett.6c04076

## How it works

The browser loads [Pyodide](https://pyodide.org) (Python in WebAssembly) with numpy and scipy inside a Web Worker
and runs the original model code from `py/gala/` with the fit routine in `py/gala_web.py`. The first visit
downloads about 30 MB (cached afterwards); a fit then takes about 20–150 ms. The UI is plain JavaScript in `js/`,
plots use Plotly.js. Library versions are pinned in `index.html` and `js/config.js`.

- **Defaults:** start values and bounds live in `MODEL_DEFAULTS` in `py/gala_web.py`; users can change all of
  them in the **Advanced settings** panel.
- **Preprocessing:** optional background correction (off by default) → Jacobian conversion from wavelength to
  energy → normalization to the maximum inside the fit range.
- **Plot style:** white panels, inward ticks, the fit as a thin black line; spectra are colored by their peak
  wavelength, or with a blue-to-orange map in series analysis.

### E_G and E_max

`E_G` is the fit parameter `x_0`, the center of the Gaussian. With `w_h ≠ w_l` the maximum of the fitted
GaLa curve is shifted from `x_0`, so the website also reports `E_max`, the energy of that maximum
(found numerically on the fitted curve; its uncertainty is propagated from the fit covariance).

The website also reports the **FWHM** of the fitted curve: the distance between the two half-maximum crossings of
the plotted fit (2000 points over the fit range, linear interpolation between grid points), in meV and, between the
same two points, in nm. Its uncertainty is propagated from the fit covariance in the same way.

## Run locally

The page must be served over HTTP (not opened as a `file://`), because it loads a Web Worker and Python files:

```bash
python -m http.server 8000
# open http://localhost:8000
```

## License

Website code: see `LICENSE`. The model code in `py/gala/` is copied from
[leoluber/gala](https://github.com/leoluber/gala) (MIT License, © 2026 Leo Luber, see `py/gala/LICENSE`).
