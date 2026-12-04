# Turns the downloaded public datasets into the small files Sewika ships with.
import csv, io, json, sys, re
src, out = sys.argv[1], sys.argv[2]
FIX = {'DIstrict Cold Room': 'District Cold Room', 'Distict Cold Room': 'District Cold Room', 'D(P)HO': 'DPHO'}
raw = open(src + '/facilities.csv', encoding='utf-8', newline='').read().replace('\r\n', '\n').replace('\r', '\n')
rows = []
for r in csv.DictReader(io.StringIO(raw)):
    t = FIX.get(r['hf_type'].strip(), r['hf_type'].strip())
    if not r['dist_name'].strip() or not t or t == 'Laxmipur': continue  # 11 rows with no district or a broken type
    rows.append([t, r['dist_name'].strip(), r['vdc_name1'].strip(), r['vdc_code1'].strip(), round(float(r['latitude']), 6), round(float(r['longitude']), 6)])
with open(out + '/nepal-health-facilities.csv', 'w', encoding='utf-8', newline='') as f:
    w = csv.writer(f); w.writerow(['type', 'district', 'vdc', 'vdc_code', 'latitude', 'longitude']); w.writerows(rows)
print('facilities kept', len(rows))

WANT = {
  'HWF_0024': ('chw_count', 'Community health workers (FCHVs and others)', 'people'),
  'WHS4_154': ('anc4', 'Pregnant women with at least 4 antenatal visits', '%'),
  'MDG_0000000025': ('sba', 'Births attended by skilled health personnel', '%'),
  'NUTRITION_ANAEMIA_REPRODUCTIVEAGE_PREV': ('anaemia_women', 'Women aged 15-49 with anaemia', '%'),
  'WHOSIS_000003': ('nmr', 'Newborn deaths in the first 28 days, per 1,000 live births', 'per 1,000'),
  'WHOSIS_000014': ('stillbirth', 'Stillbirths per 1,000 total births', 'per 1,000'),
  'HWF_0006': ('nurse_density', 'Nurses and midwives per 10,000 people', 'per 10,000'),
  'HWF_0009': ('midwives', 'Midwifery personnel', 'people'),
  'UHC_SCI_RMNCH': ('uhc_rmnch', 'Coverage of reproductive, maternal, newborn and child health services (index)', 'of 100'),
  'NUTRITION_ANAEMIA_CHILDREN_PREV': ('anaemia_children', 'Children aged 6-59 months with anaemia', '%'),
}
best = {}
for r in csv.DictReader(open(src + '/who.csv', encoding='utf-8')):
    c = r['GHO (CODE)']
    if c not in WANT: continue
    if r['DIMENSION (NAME)'] not in ('', 'Both sexes', 'Female', 'Total'): continue
    y = int(r['YEAR (DISPLAY)'][:4])
    if c not in best or y > best[c]['year']:
        num = r['Numeric'].strip()
        best[c] = {'year': y, 'value': float(num) if num else None, 'display': re.sub(r'\s*\[.*\]$', '', r['Value']).strip(), 'url': r['GHO (URL)']}
ind = [{'key': WANT[c][0], 'code': c, 'name': WANT[c][1], 'unit': WANT[c][2], **best[c], 'source': 'World Health Organization, Global Health Observatory'} for c in WANT if c in best]
json.dump(ind, open(out + '/who-nepal-indicators.json', 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
for i in ind: print(i['year'], i['display'], i['name'])
