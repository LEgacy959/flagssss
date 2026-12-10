export type Continent = 'EU' | 'AS' | 'AF' | 'NA' | 'SA' | 'OC';
export type Tier = 1 | 2 | 3;

export interface Country {
  iso: string;
  en: string;
  de: string;
  continent: Continent;
  /** 1 = bekannt, 2 = mittel, 3 = klein / weniger bekannt */
  tier: Tier;
  /** Optionales Gebiet (kein souveräner Staat) */
  territory: boolean;
  aliases: string[];
  flag: string;
  flagHi: string;
}

export const CONTINENTS: { id: Continent; de: string; en: string }[] = [
  { id: 'EU', de: 'Europa', en: 'Europe' },
  { id: 'AS', de: 'Asien', en: 'Asia' },
  { id: 'AF', de: 'Afrika', en: 'Africa' },
  { id: 'NA', de: 'Nordamerika', en: 'North America' },
  { id: 'SA', de: 'Südamerika', en: 'South America' },
  { id: 'OC', de: 'Ozeanien', en: 'Oceania' },
];

// Format: iso|English|Deutsch|Kontinent|Stufe|Aliase (Komma) – "t" am Ende der Stufe = Gebiet
const RAW = `
al|Albania|Albanien|EU|2
ad|Andorra|Andorra|EU|3
at|Austria|Österreich|EU|1|Oesterreich
by|Belarus|Belarus|EU|2|Weißrussland,Weissrussland,Byelorussia
be|Belgium|Belgien|EU|1
ba|Bosnia and Herzegovina|Bosnien und Herzegowina|EU|2|Bosnien,Bosnia,Bosnien-Herzegowina
bg|Bulgaria|Bulgarien|EU|2
hr|Croatia|Kroatien|EU|1
cy|Cyprus|Zypern|EU|2|Kypros
cz|Czechia|Tschechien|EU|1|Czech Republic,Tschechische Republik
dk|Denmark|Dänemark|EU|1|Daenemark
ee|Estonia|Estland|EU|2
fi|Finland|Finnland|EU|1
fr|France|Frankreich|EU|1
de|Germany|Deutschland|EU|1
gr|Greece|Griechenland|EU|1
hu|Hungary|Ungarn|EU|1
is|Iceland|Island|EU|1
ie|Ireland|Irland|EU|1|Republic of Ireland
it|Italy|Italien|EU|1
xk|Kosovo|Kosovo|EU|3
lv|Latvia|Lettland|EU|2
li|Liechtenstein|Liechtenstein|EU|3
lt|Lithuania|Litauen|EU|2
lu|Luxembourg|Luxemburg|EU|2
mt|Malta|Malta|EU|2
md|Moldova|Moldau|EU|2|Moldawien,Republik Moldau
mc|Monaco|Monaco|EU|3
me|Montenegro|Montenegro|EU|2
nl|Netherlands|Niederlande|EU|1|Holland,The Netherlands
mk|North Macedonia|Nordmazedonien|EU|2|Mazedonien,Macedonia
no|Norway|Norwegen|EU|1
pl|Poland|Polen|EU|1
pt|Portugal|Portugal|EU|1
ro|Romania|Rumänien|EU|2|Rumaenien
ru|Russia|Russland|EU|1|Russian Federation,Russische Föderation
sm|San Marino|San Marino|EU|3
rs|Serbia|Serbien|EU|2
sk|Slovakia|Slowakei|EU|2
si|Slovenia|Slowenien|EU|2
es|Spain|Spanien|EU|1
se|Sweden|Schweden|EU|1
ch|Switzerland|Schweiz|EU|1
ua|Ukraine|Ukraine|EU|1
gb|United Kingdom|Vereinigtes Königreich|EU|1|UK,Großbritannien,Grossbritannien,Great Britain,England,Britain
va|Vatican City|Vatikanstadt|EU|3|Vatikan,Vatican,Heiliger Stuhl
af|Afghanistan|Afghanistan|AS|2
am|Armenia|Armenien|AS|2
az|Azerbaijan|Aserbaidschan|AS|2|Aserbaidshan
bh|Bahrain|Bahrain|AS|3
bd|Bangladesh|Bangladesch|AS|2
bt|Bhutan|Bhutan|AS|3
bn|Brunei|Brunei|AS|3|Brunei Darussalam
kh|Cambodia|Kambodscha|AS|2
cn|China|China|AS|1|Volksrepublik China,PR China
ge|Georgia|Georgien|AS|2
in|India|Indien|AS|1
id|Indonesia|Indonesien|AS|1
ir|Iran|Iran|AS|1
iq|Iraq|Irak|AS|2
il|Israel|Israel|AS|1
jp|Japan|Japan|AS|1
jo|Jordan|Jordanien|AS|2
kz|Kazakhstan|Kasachstan|AS|2
kw|Kuwait|Kuwait|AS|2
kg|Kyrgyzstan|Kirgisistan|AS|3|Kirgistan,Kirgisien,Kyrgyz Republic
la|Laos|Laos|AS|3
lb|Lebanon|Libanon|AS|2
my|Malaysia|Malaysia|AS|2
mv|Maldives|Malediven|AS|3
mn|Mongolia|Mongolei|AS|2
mm|Myanmar|Myanmar|AS|2|Burma,Birma
np|Nepal|Nepal|AS|2
kp|North Korea|Nordkorea|AS|2
om|Oman|Oman|AS|3
pk|Pakistan|Pakistan|AS|2
ps|Palestine|Palästina|AS|3|Palaestina,State of Palestine
ph|Philippines|Philippinen|AS|2
qa|Qatar|Katar|AS|3
sa|Saudi Arabia|Saudi-Arabien|AS|1|Saudi Arabien
sg|Singapore|Singapur|AS|2
kr|South Korea|Südkorea|AS|1|Suedkorea
lk|Sri Lanka|Sri Lanka|AS|2|Ceylon
sy|Syria|Syrien|AS|2
tw|Taiwan|Taiwan|AS|2
tj|Tajikistan|Tadschikistan|AS|3|Tadjikistan
th|Thailand|Thailand|AS|1
tl|Timor-Leste|Osttimor|AS|3|East Timor,Timor Leste
tr|Turkey|Türkei|AS|1|Turkiye,Türkiye
tm|Turkmenistan|Turkmenistan|AS|3
ae|United Arab Emirates|Vereinigte Arabische Emirate|AS|2|UAE,VAE,Emirate
uz|Uzbekistan|Usbekistan|AS|3
vn|Vietnam|Vietnam|AS|1
ye|Yemen|Jemen|AS|2
dz|Algeria|Algerien|AF|2
ao|Angola|Angola|AF|2
bj|Benin|Benin|AF|3
bw|Botswana|Botsuana|AF|2|Botswana
bf|Burkina Faso|Burkina Faso|AF|3
bi|Burundi|Burundi|AF|3
cv|Cape Verde|Kap Verde|AF|3|Kapverden,Cabo Verde,Cape Verde Islands
cm|Cameroon|Kamerun|AF|2
cf|Central African Republic|Zentralafrikanische Republik|AF|3|Zentralafrika
td|Chad|Tschad|AF|3
km|Comoros|Komoren|AF|3
cg|Republic of the Congo|Republik Kongo|AF|3|Kongo-Brazzaville,Congo-Brazzaville,Kongo Brazzaville
cd|DR Congo|Demokratische Republik Kongo|AF|2|DRC,Kongo-Kinshasa,Congo-Kinshasa,Democratic Republic of the Congo,DR Kongo
ci|Ivory Coast|Elfenbeinküste|AF|2|Cote d'Ivoire,Côte d'Ivoire,Elfenbeinkueste
dj|Djibouti|Dschibuti|AF|3|Djibouti
gq|Equatorial Guinea|Äquatorialguinea|AF|3|Aequatorialguinea
er|Eritrea|Eritrea|AF|3
sz|Eswatini|Eswatini|AF|3|Swaziland,Swasiland
et|Ethiopia|Äthiopien|AF|2|Aethiopien
ga|Gabon|Gabun|AF|3|Gabon
gm|Gambia|Gambia|AF|3|The Gambia
gh|Ghana|Ghana|AF|2
gn|Guinea|Guinea|AF|3
gw|Guinea-Bissau|Guinea-Bissau|AF|3|Guinea Bissau
ke|Kenya|Kenia|AF|1
ls|Lesotho|Lesotho|AF|3
lr|Liberia|Liberia|AF|3
ly|Libya|Libyen|AF|2
mg|Madagascar|Madagaskar|AF|2
mw|Malawi|Malawi|AF|3
ml|Mali|Mali|AF|2
mr|Mauritania|Mauretanien|AF|3
mu|Mauritius|Mauritius|AF|3
ma|Morocco|Marokko|AF|1
mz|Mozambique|Mosambik|AF|2|Mocambique
na|Namibia|Namibia|AF|2
ne|Niger|Niger|AF|3
ng|Nigeria|Nigeria|AF|1
rw|Rwanda|Ruanda|AF|3
st|Sao Tome and Principe|São Tomé und Príncipe|AF|3|Sao Tome und Principe,Sao Tome,São Tomé
sn|Senegal|Senegal|AF|2
sc|Seychelles|Seychellen|AF|3
sl|Sierra Leone|Sierra Leone|AF|3
so|Somalia|Somalia|AF|3
za|South Africa|Südafrika|AF|1|Suedafrika
ss|South Sudan|Südsudan|AF|3|Suedsudan
sd|Sudan|Sudan|AF|2
tz|Tanzania|Tansania|AF|2
tg|Togo|Togo|AF|3
tn|Tunisia|Tunesien|AF|2
ug|Uganda|Uganda|AF|2
zm|Zambia|Sambia|AF|2
zw|Zimbabwe|Simbabwe|AF|2
eg|Egypt|Ägypten|AF|1|Aegypten
ag|Antigua and Barbuda|Antigua und Barbuda|NA|3|Antigua
bs|Bahamas|Bahamas|NA|3|The Bahamas
bb|Barbados|Barbados|NA|3
bz|Belize|Belize|NA|3
ca|Canada|Kanada|NA|1
cr|Costa Rica|Costa Rica|NA|2
cu|Cuba|Kuba|NA|1
dm|Dominica|Dominica|NA|3
do|Dominican Republic|Dominikanische Republik|NA|2|Dom Rep
sv|El Salvador|El Salvador|NA|3
gd|Grenada|Grenada|NA|3
gt|Guatemala|Guatemala|NA|2
ht|Haiti|Haiti|NA|2
hn|Honduras|Honduras|NA|2
jm|Jamaica|Jamaika|NA|2
mx|Mexico|Mexiko|NA|1
ni|Nicaragua|Nicaragua|NA|2
pa|Panama|Panama|NA|2
kn|Saint Kitts and Nevis|St. Kitts und Nevis|NA|3|St Kitts und Nevis,Saint Kitts und Nevis,St Kitts and Nevis,Sankt Kitts und Nevis
lc|Saint Lucia|St. Lucia|NA|3|St Lucia,Sankt Lucia
vc|Saint Vincent and the Grenadines|St. Vincent und die Grenadinen|NA|3|St Vincent und die Grenadinen,Saint Vincent und die Grenadinen,St Vincent and the Grenadines
tt|Trinidad and Tobago|Trinidad und Tobago|NA|3|Trinidad
us|United States|Vereinigte Staaten|NA|1|USA,US,Amerika,United States of America,Vereinigte Staaten von Amerika
ar|Argentina|Argentinien|SA|1
bo|Bolivia|Bolivien|SA|2
br|Brazil|Brasilien|SA|1
cl|Chile|Chile|SA|1
co|Colombia|Kolumbien|SA|2
ec|Ecuador|Ecuador|SA|2
gy|Guyana|Guyana|SA|3
py|Paraguay|Paraguay|SA|2
pe|Peru|Peru|SA|2
sr|Suriname|Suriname|SA|3
uy|Uruguay|Uruguay|SA|2
ve|Venezuela|Venezuela|SA|2
au|Australia|Australien|OC|1
fj|Fiji|Fidschi|OC|3
ki|Kiribati|Kiribati|OC|3
mh|Marshall Islands|Marshallinseln|OC|3
fm|Micronesia|Mikronesien|OC|3|Föderierte Staaten von Mikronesien
nr|Nauru|Nauru|OC|3
nz|New Zealand|Neuseeland|OC|1
pw|Palau|Palau|OC|3
pg|Papua New Guinea|Papua-Neuguinea|OC|3|Papua Neuguinea
ws|Samoa|Samoa|OC|3
sb|Solomon Islands|Salomonen|OC|3|Salomonen,Salomon-Inseln
to|Tonga|Tonga|OC|3
tv|Tuvalu|Tuvalu|OC|3
vu|Vanuatu|Vanuatu|OC|3
gl|Greenland|Grönland|NA|3t|Groenland
pr|Puerto Rico|Puerto Rico|NA|3t
hk|Hong Kong|Hongkong|AS|3t|Hong-Kong
fo|Faroe Islands|Färöer|EU|3t|Faroer,Färöer-Inseln,Faroe
gi|Gibraltar|Gibraltar|EU|3t
nc|New Caledonia|Neukaledonien|OC|3t
pf|French Polynesia|Französisch-Polynesien|OC|3t|Franzoesisch-Polynesien
ai|Anguilla|Anguilla|NA|3t
aw|Aruba|Aruba|NA|3t
bm|Bermuda|Bermuda|NA|3t
vg|British Virgin Islands|Britische Jungferninseln|NA|3t|BVI
ky|Cayman Islands|Kaimaninseln|NA|3t|Cayman
ck|Cook Islands|Cookinseln|OC|3t
cw|Curaçao|Curaçao|NA|3t|Curacao
fk|Falkland Islands|Falklandinseln|SA|3t
gf|French Guiana|Französisch-Guayana|SA|3t|Franzoesisch-Guayana
gp|Guadeloupe|Guadeloupe|NA|3t
gu|Guam|Guam|OC|3t
gg|Guernsey|Guernsey|EU|3t
im|Isle of Man|Isle of Man|EU|3t|Isle of Man
je|Jersey|Jersey|EU|3t
mq|Martinique|Martinique|NA|3t
yt|Mayotte|Mayotte|AF|3t
mo|Macau|Macau|AS|3t|Macao
nu|Niue|Niue|OC|3t
re|Réunion|Réunion|AF|3t|Reunion
sx|Sint Maarten|Sint Maarten|NA|3t
gs|South Georgia|Südgeorgien|SA|3t|South Georgia and the South Sandwich Islands
tc|Turks and Caicos Islands|Turks- und Caicosinseln|NA|3t
vi|United States Virgin Islands|Amerikanische Jungferninseln|NA|3t|US Virgin Islands,USVI
ax|Åland Islands|Ålandinseln|EU|3t|Aland Islands,Aland
`;

export const COUNTRIES: Country[] = RAW.trim()
  .split('\n')
  .map((line) => {
    const [iso, en, de, continent, tierRaw, aliases] = line.split('|');
    return {
      iso,
      en,
      de,
      continent: continent as Continent,
      tier: Number(tierRaw[0]) as Tier,
      territory: tierRaw.endsWith('t'),
      aliases: aliases ? aliases.split(',') : [],
      flag: `https://flagcdn.com/w640/${iso}.png`,
      flagHi: `https://flagcdn.com/w1280/${iso}.png`,
    };
  });

export const COUNTRY_BY_ISO: Record<string, Country> = Object.fromEntries(COUNTRIES.map((c) => [c.iso, c]));

export function validateCountryData(countries: readonly Country[] = COUNTRIES): string[] {
  const issues: string[] = [];
  const seen = new Set<string>();
  const continentIds = new Set(CONTINENTS.map((continent) => continent.id));
  const countryIds = new Set(countries.map((country) => country.iso));

  for (const country of countries) {
    if (!/^[a-z]{2}$/.test(country.iso)) issues.push(`${country.iso}: ISO code must be two lowercase letters`);
    if (seen.has(country.iso)) issues.push(`${country.iso}: duplicate ISO code`);
    seen.add(country.iso);
    if (typeof country.en !== 'string' || !country.en.trim() || typeof country.de !== 'string' || !country.de.trim()) {
      issues.push(`${country.iso}: missing country name`);
    }
    if (!continentIds.has(country.continent)) issues.push(`${country.iso}: invalid continent`);
    if (![1, 2, 3].includes(country.tier)) issues.push(`${country.iso}: invalid difficulty tier`);
    if (typeof country.territory !== 'boolean') issues.push(`${country.iso}: invalid territory marker`);
    if (country.flag !== `https://flagcdn.com/w640/${country.iso}.png`) issues.push(`${country.iso}: invalid standard flag URL`);
    if (country.flagHi !== `https://flagcdn.com/w1280/${country.iso}.png`) issues.push(`${country.iso}: invalid high-resolution flag URL`);
    if (!Array.isArray(country.aliases) || country.aliases.some((alias) => typeof alias !== 'string' || !alias.trim())) {
      issues.push(`${country.iso}: invalid aliases`);
    }
  }

  for (const continent of CONTINENTS) {
    if (!countries.some((country) => country.continent === continent.id && !country.territory)) {
      issues.push(`${continent.id}: no sovereign countries available`);
    }
  }
  SIMILAR_GROUPS.forEach((group, index) => {
    group.forEach((iso) => {
      if (!countryIds.has(iso)) issues.push(`similar group ${index + 1}: unknown country ${iso}`);
    });
  });
  return issues;
}

/** Gruppen ähnlicher Flaggen (Expert-Modus, Vergleichsansicht im Lernmodus) */
export const SIMILAR_GROUPS: string[][] = [
  ['ro', 'td', 'ad', 'md'],
  ['id', 'mc', 'pl'],
  ['au', 'nz', 'fj'],
  ['ie', 'ci', 'it', 'mx'],
  ['nl', 'lu', 'hr', 'ru', 'sk', 'si'],
  ['no', 'is', 'dk', 'se', 'fi'],
  ['ve', 'co', 'ec'],
  ['sn', 'ml', 'gn', 'cm', 'gh'],
  ['sd', 'eg', 'ye', 'iq', 'sy'],
  ['gt', 'sv', 'hn', 'ni'],
  ['cu', 'pr', 'cl', 'us'],
  ['ch', 'tg', 'ge'],
  ['us', 'lr', 'my'],
  ['th', 'cr'],
  ['bf', 'cv', 'st'],
  ['am', 'bj', 'lt'],
  ['ae', 'kw', 'jo', 'ps'],
  ['bd', 'jp', 'pw'],
  ['gb', 'nz', 'au', 'tv'],
  ['at', 'lv', 'pe'],
];

export const SIMILAR_ISO = new Set(SIMILAR_GROUPS.flat());

export function similarTo(iso: string): Country[] {
  const out = new Set<string>();
  SIMILAR_GROUPS.forEach((g) => {
    if (g.includes(iso)) g.forEach((i) => i !== iso && out.add(i));
  });
  return [...out].map((i) => COUNTRY_BY_ISO[i]).filter(Boolean);
}
