// Freight network: real node coordinates (lat, lon) and schematic fallback paths.
// Real geometry comes from routes.js (tools/osm_routes.py); capacities, flows and results from results.js (model/run.py).

window.NET = (() => {
  const NODES = {
    OCN: { n: 'Ocnița', ll: [48.385, 27.440], t: 'city' },
    OTA: { n: 'Otaci', ll: [48.430, 27.790], t: 'border' },
    BAL: { n: 'Bălți', ll: [47.761, 27.929], t: 'major' },
    SCU: { n: 'Sculeni', ll: [47.329, 27.600], t: 'border' },
    UNG: { n: 'Ungheni', ll: [47.210, 27.800], t: 'gauge' },
    IAS: { n: 'Iași', ll: [47.158, 27.601], t: 'foreign' },
    LEU: { n: 'Leușeni', ll: [46.797, 28.177], t: 'border' },
    HUS: { n: 'Huși', ll: [46.674, 28.060], t: 'foreign' },
    CHI: { n: 'Chișinău', ll: [47.010, 28.863], t: 'capital' },
    BEN: { n: 'Tighina', ll: [46.831, 29.478], t: 'uncertain' },
    BAS: { n: 'Basarabeasca', ll: [46.333, 28.963], t: 'city' },
    COM: { n: 'Comrat', ll: [46.297, 28.656], t: 'city' },
    CEA: { n: 'Ceadîr-Lunga', ll: [46.062, 28.832], t: 'city' },
    CAH: { n: 'Cahul', ll: [45.904, 28.194], t: 'city' },
    GIU: { n: 'Giurgiulești', ll: [45.478, 28.200], t: 'port' },
    GAL: { n: 'Galați', ll: [45.435, 28.008], t: 'foreign' },
    REN: { n: 'Reni', ll: [45.457, 28.276], t: 'foreign' },
    PAL: { n: 'Palanca', ll: [46.411, 30.090], t: 'border' },
    ODE: { n: 'Odesa', ll: [46.482, 30.723], t: 'foreign' },
    SUL: { n: 'Sulina · Black Sea', ll: [45.156, 29.654], t: 'foreign' }
  };

  // mode: rail | road | water
  const EDGES = {
    p1:  { name: 'Giurgiulești ↔ Black Sea (Danube)', mode: 'water', gauge: '—', path: ['GIU', [45.44, 28.29], [45.27, 28.46], [45.33, 28.70], [45.22, 28.86], [45.18, 29.20], 'SUL'] },
    p2:  { name: 'Port of Reni ↔ Black Sea (alternative, Ukraine)', mode: 'water', gauge: '—', external: true, path: ['REN', [45.27, 28.46], [45.18, 29.20], 'SUL'] },
    p3:  { name: 'Port of Galați ↔ Black Sea (alternative, Romania)', mode: 'water', gauge: '—', external: true, path: ['GAL', [45.44, 28.29], [45.27, 28.46], [45.18, 29.20], 'SUL'] },
    r1:  { name: 'Rail Ocnița ↔ Bălți', mode: 'rail', gauge: '1520', path: ['OCN', [48.035, 27.813], 'BAL'] },
    r2:  { name: 'Rail Bălți ↔ Ungheni', mode: 'rail', gauge: '1520', path: ['BAL', [47.573, 27.709], 'UNG'] },
    r3:  { name: 'Rail Ungheni ↔ Chișinău', mode: 'rail', gauge: '1520', path: ['UNG', [47.255, 28.310], [47.140, 28.610], 'CHI'] },
    r4:  { name: 'Rail Chișinău ↔ Tighina', mode: 'rail', gauge: '1520', path: ['CHI', [46.890, 29.300], 'BEN'] },
    r13: { name: 'Rail Tighina ↔ Odesa (via Tiraspol)', mode: 'rail', gauge: '1520', uncertain: true, path: ['BEN', [46.840, 29.630], [46.700, 30.050], 'ODE'] },
    r5:  { name: 'Rail Chișinău ↔ Basarabeasca', mode: 'rail', gauge: '1520', path: ['CHI', [46.960, 28.800], [46.690, 29.050], 'BAS'] },
    r6:  { name: 'Rail Basarabeasca ↔ Ceadîr-Lunga', mode: 'rail', gauge: '1520', path: ['BAS', 'CEA'] },
    r7:  { name: 'Rail Ceadîr-Lunga ↔ Giurgiulești', mode: 'rail', gauge: '1520', path: ['CEA', [45.900, 28.670], [45.530, 28.450], 'GIU'] },
    r8:  { name: 'Rail Cahul ↔ Giurgiulești', mode: 'rail', gauge: '1520/1435', path: ['CAH', [45.570, 28.170], 'GIU'] },
    r10: { name: 'Rail Ungheni ↔ Iași (gauge break)', mode: 'rail', gauge: '1520/1435', path: ['UNG', 'IAS'] },
    r11: { name: 'Rail Giurgiulești ↔ Galați', mode: 'rail', gauge: '1435', path: ['GIU', [45.455, 28.110], 'GAL'] },
    r12: { name: 'Rail Giurgiulești ↔ Reni', mode: 'rail', gauge: '1520', path: ['GIU', 'REN'] },
    d1:  { name: 'M1 Chișinău ↔ Leușeni', mode: 'road', gauge: '—', path: ['CHI', [46.930, 28.470], 'LEU'] },
    d2:  { name: 'Road Sculeni ↔ Ungheni', mode: 'road', gauge: '—', path: ['SCU', 'UNG'] },
    d3:  { name: 'M3 Chișinău ↔ Comrat', mode: 'road', gauge: '—', path: ['CHI', [46.520, 28.780], 'COM'] },
    d4:  { name: 'M3 Comrat ↔ Giurgiulești (Vulcănești)', mode: 'road', gauge: '—', path: ['COM', [45.684, 28.403], 'GIU'] },
    d5:  { name: 'R30 Chișinău ↔ Palanca', mode: 'road', gauge: '—', path: ['CHI', [46.640, 29.410], [46.510, 29.660], 'PAL'] },
    d6:  { name: 'Road Palanca ↔ Odesa', mode: 'road', gauge: '—', path: ['PAL', 'ODE'] },
    d7:  { name: 'Road Otaci ↔ Bălți', mode: 'road', gauge: '—', path: ['OTA', [48.150, 27.810], 'BAL'] },
    d8:  { name: 'Road bridge Giurgiulești ↔ Galați', mode: 'road', gauge: '—', path: ['GIU', [45.430, 28.120], 'GAL'] },
    d9:  { name: 'Road Sculeni ↔ Iași', mode: 'road', gauge: '—', path: ['SCU', 'IAS'] },
    d10: { name: 'Road Leușeni ↔ Huși (Albița)', mode: 'road', gauge: '—', path: ['LEU', 'HUS'] }
  };

  // Context for each segment; the numbers (tonnes, losses) come from the model (results.js)
  const WHY = {
    p1: 'Moldova’s only own deep-water outlet. Without it, cargo has to go through the ports of Reni and Galați, which have limited capacity.',
    p2: 'Ukrainian Danube port, used as a fallback route. Outside Moldova, so it is not cut or protected in the model.',
    p3: 'Romanian Danube port, used as a fallback route. Outside Moldova, so it is not cut or protected in the model.',
    r1: 'Links the north (Ocnița) to Bălți, the country’s second rail hub.',
    r2: 'Carries northern grain down to Ungheni, where it is transshipped towards the EU.',
    r3: 'The main rail line between the capital and the Romanian border.',
    r4: 'Leads into the Transnistrian region; onward transit to Odesa is treated as unavailable.',
    r5: 'The southern line via Căinari. Connects Chișinău to Basarabeasca and to the port by rail.',
    r6: 'Rail link Basarabeasca–Ceadîr-Lunga, part of the axis to the port.',
    r7: 'The last rail section into the port of Giurgiulești. Almost all rail freight for the port runs here.',
    r8: 'Short Cahul–Giurgiulești line with mixed 1520/1435 gauge.',
    r10: 'Transshipment at the 1520/1435 gauge break, the main rail gateway to the EU.',
    r11: 'Rail line to Galați on European 1435 mm gauge.',
    r12: 'Short rail link to the port of Reni in Ukraine.',
    d1: 'The M1, the main road link between Chișinău and the EU, through the Leușeni crossing.',
    d2: 'Road to the Sculeni crossing, the road bypass for Ungheni.',
    d3: 'The M3 south, between Chișinău and Comrat.',
    d4: 'The only major road to the port. The Vulcănești bridge is a single point of failure.',
    d5: 'The R30 to the Palanca crossing and Odesa, bypassing the Transnistrian region.',
    d6: 'Road through Ukraine to Odesa.',
    d7: 'Road to the Otaci crossing in the north.',
    d8: 'Road bridge to Galați, the port’s road exit to Romania.',
    d9: 'The Sculeni crossing towards Iași.',
    d10: 'The Leușeni–Albița crossing to Huși, the M1’s continuation into Romania.',
    r13: 'Runs through the Transnistrian region. The model treats it as unavailable.'
  };

  return { NODES, EDGES, WHY };
})();
