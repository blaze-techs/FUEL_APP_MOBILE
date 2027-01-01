/**
 * EPRA maximum pump prices for every town in EPRA's own table.
 *
 * Copied from https://www.epra.go.ke/pump-prices on 1 January 2027 and compared
 * with the prices printed by The Star and two other sites. To load a new cycle,
 * replace EPRA_CYCLE and the table together.
 *
 * Each line: town | petrol | diesel | kerosene (KSh per litre) | latitude | longitude.
 * Towns without a position are found by name only.
 */
export const EPRA_CYCLE = { from: "2026-12-15", to: "2027-01-14" } as const;

const TABLE = `
Ahero|223.51|224.71|195.28|-0.174|34.919
Alale|226.40|227.60|198.17
Archers Post|227.60|228.80|199.38|0.640|37.666
Arror|224.70|225.89|196.46
Asembo|223.29|224.49|195.07
Asilong|225.19|226.39|196.97
Awasi|223.11|224.31|194.88|-0.168|35.082
Barwessa|224.92|226.12|196.70
Bomet|224.97|226.15|196.73|-0.781|35.342
Bondo|223.51|224.71|195.28|-0.096|34.273
Bungoma|224.40|225.60|196.17|0.564|34.561
Burgich|225.78|226.98|197.55
Burnt Forest|223.10|224.29|194.86|0.217|35.432
Busia|224.57|225.77|196.33|0.460|34.112
Bute|236.62|237.42|207.90|3.359|39.420
Chebara|223.80|225.00|195.57
Chepareria|225.12|226.31|196.88|1.306|35.204
Chepkorniswo|224.84|226.04|196.61
Cheptulu|223.86|225.05|195.63
Chuka|226.25|227.05|197.53|-0.333|37.646
Chwele|224.84|226.04|196.60|0.762|34.549
Dadaab|232.56|233.36|203.84|0.052|40.309
Doldo|227.96|228.76|199.24
Eldama Ravine|224.51|225.70|196.28|0.052|35.727
Eldas|241.39|242.18|212.66|2.492|39.567
Eldoret|223.51|224.71|195.29|0.520|35.270
El Wak|240.87|241.66|212.14|2.809|40.929
Embu|225.40|226.20|196.68|-0.540|37.457
Endebes|224.61|225.81|196.39
Engineer|225.24|226.03|196.51|-0.605|36.576
Etago|225.51|226.69|197.27
Funyula|224.34|225.53|196.11|0.279|34.119
Garissa|230.33|231.13|201.61|-0.453|39.646
Garsen|224.26|225.05|195.54|-2.266|40.110
Gilgil|222.33|223.53|194.11|-0.504|36.318
Habaswein|234.66|235.46|205.94|1.017|39.491
Hadado|234.35|235.15|205.63
Harambee|223.24|224.43|195.00
Hola|226.24|227.04|197.52|-1.483|40.033
Homa Bay|224.48|225.68|196.26|-0.527|34.457
Ikonge|223.76|224.95|195.52
Isebania|226.32|227.51|198.08|-1.225|34.464
Isiolo|228.38|229.17|199.65|0.355|37.582
Iten|223.51|224.71|195.29|0.670|35.508
Kabarnet|224.35|225.55|196.13|0.492|35.743
Kabartonjo|224.51|225.70|196.28
Kabiyet|223.17|224.37|194.95
Kacheliba|225.42|226.62|197.20
Kachibora|223.80|225.00|195.57
Kaibichbich|224.76|225.95|196.53
Kaiboi|223.26|224.46|195.03
Kainuk|226.51|227.70|198.28|1.774|35.506
Kajiado|224.30|225.10|195.57|-1.852|36.777
Kakamega|223.25|224.45|195.02|0.284|34.752
Kakuma|232.46|233.66|204.23|3.714|34.857
Kalacha|236.46|237.26|207.73
Kalemngorok|227.26|228.45|199.02
Kaloleni|220.72|221.52|192.00|-3.814|39.631
Kalokol|231.13|232.32|202.90|3.517|35.845
Kaplamai|223.84|225.03|195.61
Kapcherop|224.16|225.34|195.92|1.040|35.321
Kapedo|227.72|228.91|199.49
Kapenguria|224.78|225.97|196.55|1.239|35.112
Kapese|228.24|229.43|200.01
Kapsabet|223.20|224.39|194.97|0.204|35.105
Kapsowar|223.98|225.18|195.76|0.979|35.559
Kaptarakwa|223.49|224.69|195.25
Kapsokwony|224.92|226.11|196.69|0.852|34.702
Kehancha|226.46|227.66|198.23|-1.193|34.620
Kericho|223.98|225.18|195.76|-0.368|35.283
Kerina|224.79|225.99|196.57
Keringet|224.32|225.52|196.10|-0.468|35.682
Keroka|224.61|225.80|196.38|-0.776|34.947
Kerugoya|225.28|226.07|196.55|-0.499|37.280
Kesses|223.51|224.71|195.29|0.302|35.314
Keumbu|224.70|225.88|196.46
Kibish|236.14|237.34|207.92
Kiganjo|225.78|226.57|197.05|-0.396|37.000
Kilgoris|225.40|226.60|197.17|-1.008|34.878
Kilifi|221.62|222.42|192.90|-3.630|39.850
Kiminini|224.05|225.25|195.83|0.893|34.925
Kimilili|224.72|225.91|196.48|0.788|34.716
Kimwarer|223.68|224.87|195.45
Kipipiri|222.75|223.95|194.52
Kiplombe|223.51|224.71|195.29
Kipsaraman|226.38|227.58|198.15
Kisii|224.59|225.78|196.36|-0.682|34.767
Kisumu|223.51|224.71|195.28|-0.102|34.762
Kitale|223.76|224.96|195.53|1.016|35.006
Kitui|226.09|226.88|197.36|-1.367|38.011
Kiwawa|226.40|227.60|198.17
Kobujoi|223.93|225.12|195.70
Korr|233.27|234.07|204.54
Kunyao|225.86|227.06|197.63
Kwale|221.16|221.96|192.45|-4.174|39.452
Kwanza|224.94|226.14|196.71
Laisamis|231.75|232.55|203.03|1.593|37.806
Lamu|225.79|226.58|197.07|-2.272|40.902
Lamuria|226.54|227.34|197.82
Liboi|234.79|235.58|206.06|0.354|40.874
Likoni Mainland|221.16|221.96|192.45
Lodosoit|229.37|230.57|201.14
Lodwar|229.90|231.10|201.67|3.120|35.596
Loima|228.49|229.68|200.25
Lokichar|228.30|229.49|200.07|2.381|35.651
Lokichoggio|234.38|235.57|206.15|4.208|34.354
Lokiriama|231.00|232.20|202.78
Lokitaung|235.78|236.97|207.54|4.264|35.757
Lokori|228.89|230.07|200.65|1.945|36.021
Lomut|227.72|228.91|199.49
Londiani|222.82|224.01|194.58|-0.166|35.594
Loruk|226.18|227.36|197.94
Loyangalani|236.57|237.35|207.84|2.757|36.719
Lugari|224.38|225.57|196.15
Lungalunga|221.97|222.77|193.26|-4.553|39.124
Machakos|224.01|224.80|195.28|-1.522|37.265
Magenche|225.67|226.87|197.45
Magumu|224.36|225.15|195.63
Mai Mahiu|223.82|224.61|195.09|-0.989|36.585
Maikona|235.58|236.38|206.85
Makuyu|224.09|224.88|195.36
Malaba|225.05|226.24|196.82|0.635|34.282
Malava|223.76|224.95|195.52|0.447|34.854
Malindi|221.95|222.74|193.23|-3.218|40.117
Mandera|244.62|245.41|215.89|3.937|41.857
Maralal|226.10|227.30|197.88|1.097|36.698
Marani|224.21|225.41|195.99
Marereni|223.01|223.81|194.29|-2.860|40.151
Marich|225.61|226.80|197.38
Marigat|223.56|224.76|195.33|0.471|35.986
Marimanti|227.33|228.13|198.61|-0.155|37.976
Marsabit|236.27|237.06|207.54|2.335|37.991
Matunda|223.15|224.35|194.93|0.844|35.137
Matuu|225.06|225.86|196.34|-1.145|37.547
Maua|229.34|230.13|200.61|0.233|37.941
Mbale|223.51|224.71|195.28|0.082|34.721
Mbita|224.46|225.66|196.24|-0.425|34.207
Merille|231.27|232.06|202.54
Merti|232.22|233.02|203.50|1.067|38.666
Meru|228.61|229.40|199.88|0.046|37.656
Migori|225.86|227.05|197.63|-1.063|34.473
Minjila|224.11|224.91|195.39
Modogashe|234.89|235.69|206.17|0.733|39.170
Mogotio|222.31|223.51|194.09|-0.022|35.961
Moi's Bridge|223.28|224.47|195.05|0.872|35.122
Moiben|223.20|224.39|194.97
Molo|222.46|223.65|194.23|-0.248|35.732
Mombasa|220.81|221.61|192.09|-4.055|39.664
Morpus|225.03|226.22|196.80
Moyale|238.81|239.60|210.08|3.527|39.056
Mpeketoni|225.79|226.58|197.07|-2.389|40.698
Mtito Andei|227.55|228.34|198.82|-2.690|38.167
Muhoroni|223.54|224.73|195.31|-0.158|35.196
Muhuru Bay|226.09|227.28|197.86
Mumias|223.69|224.89|195.46|0.335|34.488
Murang'a|224.46|225.26|195.74|-0.721|37.153
Mutuobare|226.27|227.07|197.55
Mwatate|223.39|224.18|194.67|-3.505|38.377
Mwingi|226.72|227.50|197.99|-0.936|38.060
Naiberi|223.51|224.71|195.29
Nairobi|223.96|224.76|195.24|-1.283|36.817
Naivasha|222.91|224.11|194.69|-0.714|36.433
Nakalale|234.25|235.44|206.02
Nakuru|222.73|223.93|194.51|-0.307|36.072
Namanga|226.11|226.90|197.38|-2.545|36.790
Nambale|224.57|225.77|196.33|0.458|34.254
Nandi Hills|223.49|224.69|195.25|0.104|35.184
Nanyuki|226.74|227.53|198.01|0.006|37.074
Narok|225.86|226.65|197.13|-1.081|35.871
Ndaragwa|223.29|224.49|195.06
Ndhiwa|225.02|226.22|196.80|-0.731|34.368
Njambini|224.90|225.70|196.17
Nkubu|228.29|229.09|199.57|-0.069|37.666
North Horr|237.81|238.61|209.09|3.322|37.070
Ntimaru|226.96|228.15|198.73
Nyahururu|222.80|223.98|194.56|0.038|36.363
Nyamira|224.09|225.28|195.86|-0.563|34.936
Nyangusu|225.26|226.45|197.02|-0.933|34.844
Nyansiongo|224.40|225.59|196.17|-0.760|35.015
Nyeri|225.84|226.63|197.11|-0.420|36.948
Ogembo|224.84|226.04|196.60|-0.801|34.726
Oldonyiro|227.42|228.22|198.70
Olenguruone|223.58|224.78|195.35|-0.586|35.688
O'lessos|223.28|224.47|195.05
Ol Kalou|222.33|223.53|194.11|-0.271|36.379
Orolwo|225.26|226.46|197.02
Ortum|225.73|226.93|197.51|1.437|35.356
Oyugis|224.11|225.30|195.88|-0.510|34.731
Port Bunyala|224.63|225.82|196.40|0.098|33.972
Rangwe|224.57|225.77|196.33
Rodi Kopany|224.59|225.78|196.36
Rongo|224.99|226.18|196.75|-0.757|34.598
Rumuruti|223.67|224.87|195.44|0.273|36.538
Saboti|224.09|225.29|195.86
Sagana|224.82|225.61|196.10|-0.668|37.209
Sambalat|225.26|226.46|197.02
Samburu|220.95|221.75|192.23|-3.795|39.264
Sebit|225.17|226.37|196.95
Sengera|225.13|226.33|196.90
Serem|224.05|225.25|195.83|0.077|34.855
Siaya|223.70|224.90|195.48|0.061|34.288
Sigor|225.99|227.18|197.76
Sindo|224.59|225.78|196.36|-0.541|34.169
Sio Port|224.55|225.74|196.31
Sipili|227.94|228.74|199.22
Sololo|237.29|238.09|208.56|3.564|38.643
Sondu|223.34|224.52|195.10|-0.391|35.013
Songor|224.74|225.93|196.51
Sotik|224.32|225.51|196.08|-0.680|35.120
Soy|223.17|224.37|194.95
Tambach|223.24|224.44|195.01
Tarbaj|238.29|239.08|209.56|2.208|40.118
Taru|221.24|222.04|192.52
Taveta|225.12|225.91|196.40|-3.399|37.683
Tenges|224.74|225.93|196.51
Thika|223.63|224.43|194.91|-1.033|37.069
Timboroa|223.55|224.75|195.32|0.086|35.530
Tindiret|224.61|225.81|196.39
Tot|225.03|226.22|196.80
Turbi|236.25|237.04|207.52
Turbo|223.10|224.29|194.86|0.634|35.048
Ugunja|223.85|225.05|195.63|0.190|34.299
Usenge|224.07|225.26|195.84|-0.067|34.057
Voi|222.85|223.64|194.13|-3.396|38.556
Wajir|238.54|239.33|209.81|1.747|40.057
Wamba|227.46|228.65|199.23|0.980|37.323
Webuye|223.86|225.05|195.63|0.600|34.771
Wundanyi|223.66|224.45|194.94|-3.396|38.357
Ziwa|223.49|224.69|195.25
`;

export interface EpraTown {
  town: string;
  petrol: number;
  diesel: number;
  kerosene: number;
  lat?: number;
  lng?: number;
}

export const EPRA_TOWNS: EpraTown[] = TABLE.trim()
  .split("\n")
  .map((line) => {
    const [town, petrol, diesel, kerosene, lat, lng] = line.split("|");
    return {
      town,
      petrol: Number(petrol),
      diesel: Number(diesel),
      kerosene: Number(kerosene),
      ...(lat ? { lat: Number(lat), lng: Number(lng) } : {}),
    };
  });

/** The town that prices a county when nothing closer is known. */
const COUNTY_TOWN: Record<string, string> = {
  baringo: "Kabarnet",
  bomet: "Bomet",
  bungoma: "Bungoma",
  busia: "Busia",
  elgeyomarakwet: "Iten",
  embu: "Embu",
  garissa: "Garissa",
  homabay: "Homa Bay",
  isiolo: "Isiolo",
  kajiado: "Kajiado",
  kakamega: "Kakamega",
  kericho: "Kericho",
  kiambu: "Thika",
  kilifi: "Kilifi",
  kirinyaga: "Kerugoya",
  kisii: "Kisii",
  kisumu: "Kisumu",
  kitui: "Kitui",
  kwale: "Kwale",
  laikipia: "Nanyuki",
  lamu: "Lamu",
  machakos: "Machakos",
  makueni: "Machakos",
  mandera: "Mandera",
  marsabit: "Marsabit",
  meru: "Meru",
  migori: "Migori",
  mombasa: "Mombasa",
  muranga: "Murang'a",
  nairobi: "Nairobi",
  nakuru: "Nakuru",
  nandi: "Kapsabet",
  narok: "Narok",
  nyamira: "Nyamira",
  nyandarua: "Ol Kalou",
  nyeri: "Nyeri",
  samburu: "Maralal",
  siaya: "Siaya",
  taitataveta: "Voi",
  tanariver: "Hola",
  tharakanithi: "Chuka",
  transnzoia: "Kitale",
  turkana: "Lodwar",
  uasingishu: "Eldoret",
  vihiga: "Mbale",
  wajir: "Wajir",
  westpokot: "Kapenguria",
};

const OTHER_SPELLINGS: Record<string, string> = {
  lokichogio: "lokichoggio",
  wundanji: "wundanyi",
  kaspokwony: "kapsokwony",
  maaimahiu: "maimahiu",
  madogashe: "modogashe",
  madogashi: "modogashe",
  likoni: "likonimainland",
  nairobicity: "nairobi",
};

/** "Homa Bay Town", "Murang'a" and "HOMABAY" compare equal. */
export function townKey(name: string): string {
  const key = String(name || "")
    .toLowerCase()
    .replace(/\b(town|township|municipality|cbd|sub-?county|county)\b/g, "")
    .replace(/[^a-z]/g, "");
  return OTHER_SPELLINGS[key] || key;
}

export function findEpraTown<T extends { town: string }>(
  name: string | undefined,
  towns: T[],
): T | undefined {
  const key = townKey(name || "");
  return key ? towns.find((t) => townKey(t.town) === key) : undefined;
}

function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * rad) / 2) ** 2 +
    Math.cos(aLat * rad) *
      Math.cos(bLat * rad) *
      Math.sin(((bLng - aLng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** A place further than this from every known town is priced by its county. */
const NEAR_KM = 40;
/** Two places with one name: further apart than this, they are not the same. */
const SAME_PLACE_KM = 60;

export interface EpraMatch {
  town: string;
  via: "town" | "nearest" | "county";
  km?: number;
}

/**
 * Which EPRA town sets the price at this place: the town itself, else the
 * nearest town on the map, else the county's main town.
 */
export function resolveEpraTown(place: {
  names?: Array<string | undefined>;
  counties?: Array<string | undefined>;
  lat?: number;
  lng?: number;
}): EpraMatch | null {
  const { lat, lng } = place;
  const here =
    Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
  const distance = (t: EpraTown) =>
    here && t.lat !== undefined && t.lng !== undefined
      ? km(lat!, lng!, t.lat, t.lng)
      : undefined;
  for (const name of place.names ?? []) {
    const hit = findEpraTown(name, EPRA_TOWNS);
    if (hit && (distance(hit) ?? 0) <= SAME_PLACE_KM)
      return { town: hit.town, via: "town" };
  }
  let best: EpraMatch | null = null;
  for (const t of EPRA_TOWNS) {
    const d = distance(t);
    if (d !== undefined && d <= NEAR_KM && d < (best?.km ?? Infinity))
      best = { town: t.town, via: "nearest", km: Math.round(d) };
  }
  if (best) return best;
  for (const county of place.counties ?? []) {
    const town = COUNTY_TOWN[townKey(county || "")];
    if (town) return { town, via: "county" };
  }
  return null;
}

/** From a typed address such as "Lodwar, Turkana, Kenya". */
export function epraTownFromText(text: string | undefined): EpraMatch | null {
  const parts = String(text || "")
    .split(/[,;|/\n]+|\s-\s/)
    .map((p) => p.trim())
    .filter(Boolean);
  return resolveEpraTown({
    // On its own, "Samburu" is the county, not the small town near Mombasa.
    names: parts.filter((p) => !/\bcounty\b|^samburu$/i.test(p)),
    counties: parts,
  });
}

/** Today in Kenya, as YYYY-MM-DD. */
export function kenyaToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}

export function cycleIsCurrent(
  cycle: { from: string; to: string },
  now: Date = new Date(),
): boolean {
  const today = kenyaToday(now);
  return today >= cycle.from && today <= cycle.to;
}
