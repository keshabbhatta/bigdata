# Real datasets on health workers, patients and maternal care in Nepal

Sewika's demo data is synthetic: real patient records are confidential, and no organisation publishes named patient files. The datasets below are the real, published data closest to what Sewika records. They come from the Government of Nepal, WHO, UNICEF, USAID (DHS Program), the World Bank and Nepali researchers. Individual-level files are anonymised survey responses, not health-post records.

## 1. Patients and mothers (individual-level, anonymised)

| Dataset | Who produced it | What is in it | How to get it |
|---|---|---|---|
| **Nepal Demographic and Health Survey (NDHS) 2022** | Ministry of Health and Population, New ERA, The DHS Program (USAID) | 13,786 households; women's antenatal care, place of delivery, who assisted the birth, postnatal checks, anaemia (haemoglobin), child vaccination | Free. Register at [dhsprogram.com](https://dhsprogram.com/) and request Nepal 2022. Catalogue and data dictionary: [World Bank Microdata Library](https://microdata.worldbank.org/catalog/5910), key indicators: [PR142](https://dhsprogram.com/pubs/pdf/PR142/PR142.pdf) |
| **Nepal Multiple Indicator Cluster Survey (MICS) 2019** | Central Bureau of Statistics, UNICEF | Women's questionnaire includes **FCHV** as an answer for who assisted the delivery and who checked the mother after birth | Free after registration: [World Bank Microdata Library, catalogue 4167](https://microdata.worldbank.org/catalog/4167/variable/V1641) |
| **Nepal MICS 2014** | Central Bureau of Statistics, UNICEF | Antenatal care and delivery assistance with an FCHV category | [Catalogue 2592](https://microdata.worldbank.org/catalog/2592/variable/F5/V625?name=MN2H) |

## 2. Health workers (FCHVs)

| Source | What it gives | Link |
|---|---|---|
| **National FCHV Survey 2007** (New ERA for USAID/Nepal) | Nationally representative survey of FCHVs: age, education, training, services given, supplies. The report is public; the raw data is not openly listed. | [Report (PDF)](https://www.dhsprogram.com/pubs/pdf/FR181/FCHV_Nepal2007.pdf) |
| **FCHV study 2008, twenty districts** (NHRC) | Companion study of FCHV work in 20 districts | [NHRC eLibrary (PDF)](https://elibrary.nhrc.gov.np/bitstream/20.500.14356/787/1/605.pdf) |
| **Department of Health Services annual reports** | Official yearly counts: about 50,024 FCHVs (FY 2070/71) and 51,470 (FY 2072/73), plus district-level service data from the national HMIS (DHIS2) | [DoHS annual report 2077/78](https://elibrary.nhrc.gov.np/bitstream/20.500.14356/2669/1/2077-78.pdf), [2074/75](https://elibrary.nhrc.gov.np/bitstream/20.500.14356/2670/1/Annual%20Report_2074_75.pdf) |
| **WHO Global Health Workforce Statistics** (indicator SH.MED.CMHW.P3) | Community health workers per 1,000 people (Nepal: 0.68, year 2004) | [World Bank indicator](https://data.worldbank.org/indicator/SH.MED.CMHW.P3?end=2020), [Our World in Data](https://ourworldindata.org/grapher/community-health-workers), [IndexMundi ranking](https://www.indexmundi.com/facts/indicators/SH.MED.CMHW.P3/rankings) |

## 3. Health facilities

| Dataset | What is in it | Link |
|---|---|---|
| **Nepal Health Facility Survey 2021** (DHS Program, MoHP) | Readiness of facilities for antenatal, delivery and child care | [Summary (PDF)](https://dhsprogram.com/pubs/pdf/SR273/SR273.pdf), [Key findings (PDF)](https://dhsprogram.com/pubs/pdf/DM175/DM175.pdf) |
| **Nepal Health Facility Survey 2015** | Same survey, earlier round | [World Bank Data Catalog](https://datacatalog.worldbank.org/search/dataset/0049210/nepal-health-facility-survey-2015) |
| **Health facilities of Nepal (points)** | Location and type of 8,975 health facilities. Data source: WHO in Nepal, dated August 2015, uploaded to HDX by what3words. CSV/GeoJSON, public domain (CC0). | [Humanitarian Data Exchange](https://data.humdata.org/dataset/health-infrastructure-nepal-3-word-addresses) |

## 4. Nepali research on FCHVs and mobile phones (closest to Sewika)

- **MATRI-SUMAN trial**, Dhanusha district: FCHV training plus text messages to pregnant women; 413 women analysed. It found better weight gain and haemoglobin in pregnancy. [Results, Frontiers in Public Health 2020](https://www.frontiersin.org/journals/public-health/articles/10.3389/fpubh.2020.00312/full) · [Protocol, BMC Health Services Research 2018](https://bmchealthservres.biomedcentral.com/track/pdf/10.1186/s12913-018-3223-6) · [Trial registration ISRCTN60684155](https://www.isrctn.com/pdf/ISRCTN60684155). The individual data is not shared publicly; ask the authors.
- **Role of FCHVs in maternal health in Nepal**, PhD thesis, University of Leeds, 2016: [White Rose eTheses](https://etheses.whiterose.ac.uk/id/eprint/16045/1/Panday%20Sarita_Role%20of%20FCHVs%20in%20maternal%20health%20in%20Nepal_June%202016.pdf)

## 5. Open data portals for Nepal

- [Open Data Nepal](https://opendatanepal.com/): about 630 datasets, including Ministry of Health and Population files
- [UNDP Nepal SDG baseline reports by province](https://www.undp.org/sites/g/files/zskgke326/files/migration/np/UNDP-NP-SDG-Baseline--Report-Province-2.pdf)
- [Global Health Data Exchange, NDHS 2022 record](https://ghdx.healthdata.org/node/528571)

## Real data already inside Sewika

- **All 8,957 public health facilities of Nepal**: health posts, sub health posts, primary health centres and hospitals, with district and coordinates. The source is the WHO Nepal list of August 2015 on HDX, in the public domain (CC0). It uses the old VDC names.
  - Analytics shows the facilities of the user's district, such as the 83 in Sindhupalchok.
  - "Sample sent to" and "Referred to" in the forms suggest real facility names from the patient's district.
- **WHO figures for Nepal**:
  - 50,396 community health workers (2024)
  - 80.5% of pregnant women with 4 or more antenatal visits (2022)
  - 80% of births with skilled attendance (2022)
  - 35.2% of women with anaemia (2023)
  - neonatal mortality of 15.3 per 1,000 (2024), and more

  These appear on the Analytics page with their year and source.
- Files and licences: `backend/src/database/reference/SOURCES.md`.

## How Sewika's demo data relates to these sources

The demo has one doctor, two FCHVs and two patients. Their readings follow the same national guidelines that NDHS and the DoHS reports measure:
- antenatal contacts around weeks 12, 16, 20–24, 28, 32 and 36
- anaemia in pregnancy below 11 g/dL haemoglobin (WHO)
- TD vaccine, iron and folic acid, calcium and albendazole
- high blood pressure at 140/90 or above

The NDHS 2022 or MICS 2019 microdata can be loaded into Sewika's analytics database to compare the app's figures with national ones. Registration with the DHS Program or the World Bank is needed first, and it has to be done by a named researcher.
