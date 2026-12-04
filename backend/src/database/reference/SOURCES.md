# Real reference data shipped with Sewika

| File | Source | Licence |
|---|---|---|
| `nepal-health-facilities.csv` | "Health Infrastructure Nepal 3 word Addresses" on the Humanitarian Data Exchange (HDX). Data source: WHO in Nepal. Dated 31 August 2015. Uploaded to HDX by what3words. https://data.humdata.org/dataset/health-infrastructure-nepal-3-word-addresses | Public domain (CC0) |
| `who-nepal-indicators.json` | "Nepal - Health Indicators", WHO Global Health Observatory data on HDX, published by the World Health Organization: https://data.humdata.org/dataset/who-data-for-npl (each row keeps its own WHO indicator URL) | CC BY-NC-SA 3.0 IGO (non-commercial, with attribution) |

`nepal-health-facilities.csv` lists 8,957 public facilities: health posts, sub health posts, primary health centres, hospitals, district offices and others, each with district, VDC and coordinates.

- The list is from 2015, so names follow the pre-2017 VDC boundaries, and facilities opened since then are missing.
- Districts are matched to the current 77. Nawalparasi and Rukum were each split in two, so their facilities count for both new districts.
- 18 rows were left out because they had no district or a broken facility type.

To rebuild both files from fresh downloads: `python tools/make-reference-data.py <download-folder> backend/src/database/reference`. The download folder needs `facilities.csv` and `who.csv` from the two HDX pages above.
