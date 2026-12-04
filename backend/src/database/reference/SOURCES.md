# Real reference data shipped with Sewika

| File | Source | Licence |
|---|---|---|
| `nepal-health-facilities.csv` | Health facilities of Nepal, Department of Health Services / Survey Department of Nepal, published by WHO Nepal on the Humanitarian Data Exchange: https://data.humdata.org/dataset/health-infrastructure-nepal-3-word-addresses | Public domain (CC0) |
| `who-nepal-indicators.json` | WHO Global Health Observatory, Nepal country data on HDX: https://data.humdata.org/dataset/who-data-for-npl (each row keeps its own WHO indicator URL) | WHO terms: free to use with attribution |

`nepal-health-facilities.csv` lists 8,957 public facilities: health posts, sub health posts, primary health centres, hospitals, district offices and others, each with district, VDC and coordinates.

- Names follow the pre-2017 VDC boundaries.
- Districts are matched to the current 77. Nawalparasi and Rukum were each split in two, so their facilities count for both new districts.
- 18 rows were left out because they had no district or a broken facility type.

To rebuild both files from fresh downloads: `python tools/make-reference-data.py <download-folder> backend/src/database/reference`. The download folder needs `facilities.csv` and `who.csv` from the two HDX pages above.
