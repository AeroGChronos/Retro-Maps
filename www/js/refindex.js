/* Retro India Maps — Searchable Map Reference Index (MIT).
   Covers authentic Survey of India (SOI) & US Army Map Service (AMS) map abbreviations,
   old & current place names, and conventional map symbols, plus localized crop-explanation helpers. */
(function (G) {
  'use strict';

  const ABBREVIATIONS = [
    // Railway & Transport
    { code: 'R.S.', aliases: ['RS', 'Rly. Stn.', 'Ry. Stn.'], meaning: 'Railway Station', group: 'Railway & Transport', note: 'Standard SOI/AMS marker for a railway station, often paired with a solid black rectangle on the track.' },
    { code: 'B.G.', aliases: ['BG'], meaning: 'Broad Gauge (5 ft 6 in / 1676 mm)', group: 'Railway & Transport', note: 'Indian main-line railway gauge. Also used in cemeteries/settlements for Burial Ground depending on context.' },
    { code: 'M.G.', aliases: ['MG'], meaning: 'Metre Gauge (3 ft 3⅜ in / 1000 mm)', group: 'Railway & Transport', note: 'Historically used across Assam, North Bengal, Bihar, Rajasthan and South India (e.g. Assam Bengal Railway).' },
    { code: 'N.G.', aliases: ['NG'], meaning: 'Narrow Gauge (2 ft 6 in / 762 mm or 2 ft / 610 mm)', group: 'Railway & Transport', note: 'Hill and light railways such as the Darjeeling Himalayan Railway (2 ft) and Kalka–Shimla (2 ft 6 in).' },
    { code: 'L.C.', aliases: ['LC'], meaning: 'Level Crossing', group: 'Railway & Transport', note: 'Where a road or cart track crosses a railway line at grade.' },
    { code: 'P.W.I.', aliases: ['PWI'], meaning: 'Permanent Way Inspector', group: 'Railway & Transport', note: 'Railway track-maintenance office or quarters near a station or yard.' },
    { code: 'T.R.', aliases: ['TR', 'Ty.'], meaning: 'Tramway / Timber Railway', group: 'Railway & Transport', note: 'Light industrial, forest, or tea-estate tramway.' },
    { code: 'C.T.', aliases: ['CT'], meaning: 'Cart Track', group: 'Railway & Transport', note: 'Unmetalled track passable by bullock carts in dry weather.' },
    { code: 'P.T.', aliases: ['PT'], meaning: 'Pack Track', group: 'Railway & Transport', note: 'Hill or forest track passable by pack animals (mules/ponies) and pedestrians.' },
    { code: 'F.B.', aliases: ['FB'], meaning: 'Foot Bridge', group: 'Railway & Transport', note: 'Bridge for pedestrians or pack traffic only.' },
    { code: 'C.W.', aliases: ['CW'], meaning: 'Causeway', group: 'Railway & Transport', note: 'Paved or raised road crossing a seasonal stream bed; may flood during monsoon.' },
    { code: 'Br.', aliases: ['Bge.'], meaning: 'Bridge', group: 'Railway & Transport', note: 'Road or railway bridge; SOI sheets sometimes add material (Iron, Girder, Suspension).' },
    { code: 'Fy.', aliases: ['Ferry'], meaning: 'Ferry', group: 'Railway & Transport', note: 'River crossing by boat or railway wagon ferry (e.g. Pandu–Amingaon on the Brahmaputra).' },
    { code: 'L.H.', aliases: ['LH'], meaning: 'Lighthouse', group: 'Railway & Transport', note: 'Coastal navigation beacon.' },

    // Rest Houses, Posts & Administration
    { code: 'D.B.', aliases: ['DB'], meaning: 'Dak Bungalow', group: 'Administration & Services', note: 'Colonial-era government rest house sited at regular stages along trunk roads for travelling officers.' },
    { code: 'I.B.', aliases: ['IB'], meaning: 'Inspection Bungalow', group: 'Administration & Services', note: 'Official rest house maintained by the Public Works, Canal, Irrigation, or Railway department.' },
    { code: 'R.H.', aliases: ['RH'], meaning: 'Rest House', group: 'Administration & Services', note: 'Government or district board rest house.' },
    { code: 'F.R.H.', aliases: ['FRH'], meaning: 'Forest Rest House', group: 'Administration & Services', note: 'Rest house inside or bordering a Reserved/Protected Forest division.' },
    { code: 'C.H.', aliases: ['CH'], meaning: 'Circuit House', group: 'Administration & Services', note: 'Senior administrative guesthouse at a district or divisional headquarters.' },
    { code: 'P.O.', aliases: ['PO'], meaning: 'Post Office', group: 'Administration & Services', note: 'Local post office; combined offices appear as P.T.O.' },
    { code: 'T.O.', aliases: ['TO'], meaning: 'Telegraph Office', group: 'Administration & Services', note: 'Electric telegraph station.' },
    { code: 'P.T.O.', aliases: ['PTO', 'P.&T.O.'], meaning: 'Post & Telegraph Office', group: 'Administration & Services', note: 'Combined post and telegraph office.' },
    { code: 'P.S.', aliases: ['PS'], meaning: 'Police Station', group: 'Administration & Services', note: 'Local police station (thana).' },
    { code: 'O.P.', aliases: ['OP'], meaning: 'Police Outpost', group: 'Administration & Services', note: 'Smaller police detachment or frontier outpost.' },
    { code: 'Thana', aliases: ['Thāna'], meaning: 'Police Station / Sub-district Headquarters', group: 'Administration & Services', note: 'Administrative and police jurisdiction unit on colonial Bengal, Bihar, and Assam sheets.' },
    { code: 'Tah.', aliases: ['Teh.', 'Tal.'], meaning: 'Tahsil / Tehsil / Taluka', group: 'Administration & Services', note: 'Revenue sub-division headquarters.' },
    { code: 'Cantt.', aliases: ['Cant.'], meaning: 'Cantonment', group: 'Administration & Services', note: 'Permanent military station and adjacent civil lines.' },
    { code: 'Disp.', aliases: ['Dispy.'], meaning: 'Dispensary', group: 'Administration & Services', note: 'Public or railway medical dispensary.' },
    { code: 'Hosp.', aliases: ['Hospl.'], meaning: 'Hospital', group: 'Administration & Services', note: 'Civil, mission, or military hospital.' },
    { code: 'Ch.', aliases: [], meaning: 'Church', group: 'Administration & Services', note: 'Christian church or mission chapel, usually accompanied by a cross symbol.' },
    { code: 'Temp.', aliases: ['Tem.'], meaning: 'Temple', group: 'Administration & Services', note: 'Hindu or Jain temple.' },
    { code: 'Mosq.', aliases: ['Idgah'], meaning: 'Mosque / Idgah', group: 'Administration & Services', note: 'Mosque or open-air Eid prayer enclosure.' },
    { code: 'Cem.', aliases: ['Cemy.'], meaning: 'Cemetery', group: 'Administration & Services', note: 'Christian or municipal burial ground.' },
    { code: 'C.G.', aliases: ['CG'], meaning: 'Camping Ground', group: 'Administration & Services', note: 'Official marching/encamping ground along military or district roads.' },

    // Survey, Terrain & Hydrology
    { code: 'B.M.', aliases: ['BM'], meaning: 'Bench Mark', group: 'Survey & Terrain', note: 'Precisely levelled elevation point (in feet on pre-1956 SOI sheets, metres on metric editions).' },
    { code: 'G.T.S.', aliases: ['GTS', 'Trig.'], meaning: 'Great Trigonometrical Survey / Triangulation Station', group: 'Survey & Terrain', note: 'Primary or secondary survey station, drawn as a small triangle (Δ) with its surveyed height.' },
    { code: 'R.F.', aliases: ['RF'], meaning: 'Reserved Forest', group: 'Survey & Terrain', note: 'State-managed forest with strict timber/land restrictions, tinted green on SOI sheets.' },
    { code: 'P.F.', aliases: ['PF'], meaning: 'Protected Forest', group: 'Survey & Terrain', note: 'Forest under partial state protection.' },
    { code: 'U.F.', aliases: ['UF'], meaning: 'Unclassed Forest', group: 'Survey & Terrain', note: 'Forest land not notified as Reserved or Protected.' },
    { code: 'T.E.', aliases: ['TE', 'T.G.'], meaning: 'Tea Estate / Tea Garden', group: 'Survey & Terrain', note: 'Very common on Darjeeling, Dooars, Assam, and Cachar sheets.' },
    { code: 'C.E.', aliases: ['CE'], meaning: 'Coffee Estate', group: 'Survey & Terrain', note: 'Common on Western Ghats, Coorg, and Nilgiri sheets.' },
    { code: 'N.', aliases: ['Nala', 'Nullah', 'Nadi'], meaning: 'Nala / Stream / Watercourse', group: 'Survey & Terrain', note: 'Small stream, ravine, or seasonal drainage channel.' },
    { code: 'R.', aliases: ['Riv.'], meaning: 'River', group: 'Survey & Terrain', note: 'Perennial or major seasonal river.' },
    { code: 'Jhil', aliases: ['Beel', 'Bil'], meaning: 'Oxbow Lake / Marsh / Wetland', group: 'Survey & Terrain', note: 'Shallow floodplain lake or swamp common in Assam, Bengal, and Bihar.' },
    { code: 'Bund', aliases: ['Embank.', 'Embkt.'], meaning: 'Embankment / Levee', group: 'Survey & Terrain', note: 'Earthen flood-control bank or dam along a river or tank.' },
    { code: 'Disty.', aliases: ['Can.'], meaning: 'Distributary / Canal', group: 'Survey & Terrain', note: 'Irrigation canal or branch distributary.' },
    { code: 'W.', aliases: ['T.W.', 'Spr.'], meaning: 'Well / Tube Well / Spring', group: 'Survey & Terrain', note: 'Water source; brackish wells are often marked “(Brackish)”.' },
    { code: 'B.P.', aliases: ['BP'], meaning: 'Boundary Pillar', group: 'Survey & Terrain', note: 'Numbered masonry pillar marking an international, state, or forest boundary.' },

    // Settlement & Vernacular Map Terms
    { code: 'Bazar', aliases: ['Bazaar'], meaning: 'Market Town or Commercial Quarter', group: 'Settlement Terms', note: 'Permanent trading settlement or market quarter.' },
    { code: 'Hat', aliases: ['Hāt', 'Haat'], meaning: 'Weekly / Periodic Market', group: 'Settlement Terms', note: 'Rural market held on fixed days of the week; very common across Bengal and Assam.' },
    { code: 'Ganj', aliases: ['Gunge'], meaning: 'Market / Grain Depot', group: 'Settlement Terms', note: 'Town or river/rail mart (e.g. Kishanganj, Karimganj).' },
    { code: 'Ghat', aliases: ['Ghāt'], meaning: 'River Landing, Ferry Crossing, or Mountain Pass', group: 'Settlement Terms', note: 'Stepped landing or steamer/ferry point on a river, or a pass through hills.' },
    { code: 'Garh', aliases: ['Kila', 'Qila'], meaning: 'Fort / Fortress', group: 'Settlement Terms', note: 'Historical fort or fortified settlement.' },
    { code: 'Kothi', aliases: ['Kuti'], meaning: 'Factory / Planter’s Bungalow / Estate House', group: 'Settlement Terms', note: 'Indigo, silk, or tea estate headquarters or trading factory.' },
    { code: 'Chawki', aliases: ['Chauki', 'Chowki'], meaning: 'Guard Post / Toll Station', group: 'Settlement Terms', note: 'Police, customs, or forest check post.' },
    { code: 'Basti', aliases: ['Busti'], meaning: 'Hamlet / Village Settlement', group: 'Settlement Terms', note: 'Rural village or tea-garden settlement.' },
    { code: 'Khas', aliases: [], meaning: 'Main / Central Village', group: 'Settlement Terms', note: 'Distinguishes the principal village from outlying hamlets.' },
    { code: 'Sarai', aliases: ['Serai'], meaning: 'Caravanserai / Roadside Inn', group: 'Settlement Terms', note: 'Walled resting place for travellers along historic highways.' },
  ];

  const PLACE_NAMES = [
    // Major colonial / historical spellings -> current names
    { oldName: 'Calcutta', currentName: 'Kolkata', region: 'West Bengal', note: 'Capital of British India until 1911; renamed Kolkata in 2001.' },
    { oldName: 'Bombay', currentName: 'Mumbai', region: 'Maharashtra', note: 'Renamed Mumbai in 1995.' },
    { oldName: 'Madras', currentName: 'Chennai', region: 'Tamil Nadu', note: 'Renamed Chennai in 1996.' },
    { oldName: 'Bangalore', currentName: 'Bengaluru', region: 'Karnataka', note: 'Officially Bengaluru since 2014.' },
    { oldName: 'Poona', currentName: 'Pune', region: 'Maharashtra', note: 'Colonial spelling used on SOI and AMS sheets.' },
    { oldName: 'Cawnpore', currentName: 'Kanpur', region: 'Uttar Pradesh', note: 'Anglicised spelling on pre-1948 maps and railway timetables.' },
    { oldName: 'Benares', aliases: ['Banaras'], currentName: 'Varanasi', region: 'Uttar Pradesh', note: 'Colonial spelling on SOI/AMS sheets.' },
    { oldName: 'Allahabad', currentName: 'Prayagraj', region: 'Uttar Pradesh', note: 'Renamed Prayagraj in 2018.' },
    { oldName: 'Baroda', currentName: 'Vadodara', region: 'Gujarat', note: 'Former princely state capital; officially Vadodara.' },
    { oldName: 'Gauhati', currentName: 'Guwahati', region: 'Assam', note: 'Colonial spelling on SOI sheets; Pandu and Amingaon were the Brahmaputra rail-ferry termini until Saraighat Bridge opened in 1962.' },
    { oldName: 'Nowgong', currentName: 'Nagaon', region: 'Assam', note: 'Colonial spelling in central Assam.' },
    { oldName: 'Sibsagar', currentName: 'Sivasagar', region: 'Assam', note: 'Former Ahom capital in upper Assam.' },
    { oldName: 'Karimganj', currentName: 'Sribhumi', region: 'Assam', note: 'Barak Valley rail junction near the Bangladesh border; renamed Sribhumi in 2024.' },
    { oldName: 'Jubbulpore', currentName: 'Jabalpur', region: 'Madhya Pradesh', note: 'Colonial spelling on SOI and GIPR/EIR maps.' },
    { oldName: 'Trichinopoly', currentName: 'Tiruchirappalli', region: 'Tamil Nadu', note: 'Major South Indian Railway junction; colonial spelling on SOI/AMS sheets.' },
    { oldName: 'Tanjore', currentName: 'Thanjavur', region: 'Tamil Nadu', note: 'Colonial spelling on SOI/AMS sheets.' },
    { oldName: 'Madura', currentName: 'Madurai', region: 'Tamil Nadu', note: 'Colonial spelling on SOI/AMS sheets.' },
    { oldName: 'Tuticorin', currentName: 'Thoothukudi', region: 'Tamil Nadu', note: 'Port and terminus of the former South Indian Railway.' },
    { oldName: 'Cape Comorin', currentName: 'Kanyakumari', region: 'Tamil Nadu', note: 'Southernmost tip of mainland India.' },
    { oldName: 'Ootacamund', currentName: 'Udhagamandalam (Ooty)', region: 'Tamil Nadu', note: 'Terminus of the Nilgiri Mountain Railway.' },
    { oldName: 'Pondicherry', currentName: 'Puducherry', region: 'Puducherry', note: 'Former French Indian territory; renamed Puducherry in 2006.' },
    { oldName: 'Vizagapatam', aliases: ['Waltair'], currentName: 'Visakhapatnam', region: 'Andhra Pradesh', note: 'Vizagapatam was the town/port name; Waltair was the major BNR/MSM railway junction.' },
    { oldName: 'Bezwada', currentName: 'Vijayawada', region: 'Andhra Pradesh', note: 'Major Krishna River railway junction.' },
    { oldName: 'Cocanada', currentName: 'Kakinada', region: 'Andhra Pradesh', note: 'East coast port and branch-line terminus.' },
    { oldName: 'Trivandrum', currentName: 'Thiruvananthapuram', region: 'Kerala', note: 'Capital of Travancore and Kerala.' },
    { oldName: 'Cochin', currentName: 'Kochi', region: 'Kerala', note: 'Historic Malabar port city.' },
    { oldName: 'Calicut', currentName: 'Kozhikode', region: 'Kerala', note: 'Historic Malabar port.' },
    { oldName: 'Quilon', currentName: 'Kollam', region: 'Kerala', note: 'Metre-gauge junction on the Shencottah–Quilon line.' },
    { oldName: 'Alleppey', currentName: 'Alappuzha', region: 'Kerala', note: 'Backwater port town.' },
    { oldName: 'Mangalore', currentName: 'Mangaluru', region: 'Karnataka', note: 'West coast port and rail terminus.' },
    { oldName: 'Mysore', currentName: 'Mysuru', region: 'Karnataka', note: 'Former princely state capital.' },
    { oldName: 'Belgaum', currentName: 'Belagavi', region: 'Karnataka', note: 'Officially Belagavi since 2014.' },
    { oldName: 'Hubli', currentName: 'Hubballi', region: 'Karnataka', note: 'Major Southern Mahratta / South Western Railway workshop and junction.' },
    { oldName: 'Bellary', currentName: 'Ballari', region: 'Karnataka', note: 'Officially Ballari since 2014.' },
    { oldName: 'Gulbarga', currentName: 'Kalaburagi', region: 'Karnataka', note: 'Officially Kalaburagi since 2014.' },
    { oldName: 'Simla', currentName: 'Shimla', region: 'Himachal Pradesh', note: 'Summer capital of British India; terminus of the Kalka–Shimla Railway.' },
    { oldName: 'Burdwan', currentName: 'Bardhaman', region: 'West Bengal', note: 'Important East Indian Railway junction.' },
    { oldName: 'Midnapore', currentName: 'Medinipur', region: 'West Bengal', note: 'Bengal Nagpur Railway station and district town.' },
    { oldName: 'Balasore', currentName: 'Baleshwar', region: 'Odisha', note: 'Coastal town on the Howrah–Madras main line.' },
    { oldName: 'Mughalsarai', aliases: ['Moghal Sarai'], currentName: 'Pt. Deen Dayal Upadhyaya Jn', region: 'Uttar Pradesh', note: 'Major East Indian Railway marshalling yard and junction; renamed in 2018.' },
    { oldName: 'Faizabad', currentName: 'Ayodhya', region: 'Uttar Pradesh', note: 'District and city renamed Ayodhya in 2018.' },
    { oldName: 'Gurgaon', currentName: 'Gurugram', region: 'Haryana', note: 'Renamed Gurugram in 2016.' },
    { oldName: 'Hoshangabad', currentName: 'Narmadapuram', region: 'Madhya Pradesh', note: 'Narmada crossing on the Great Indian Peninsula Railway; renamed in 2022.' },
    { oldName: 'Aurangabad', currentName: 'Chhatrapati Sambhajinagar', region: 'Maharashtra', note: 'Renamed in 2023.' },
    { oldName: 'Ahmednagar', currentName: 'Ahilyanagar', region: 'Maharashtra', note: 'Renamed in 2024.' },
    { oldName: 'Panjim', aliases: ['Nova Goa'], currentName: 'Panaji', region: 'Goa', note: 'Capital of Goa.' },
    { oldName: 'Ghoom', currentName: 'Ghum', region: 'West Bengal', note: 'Highest station on the Darjeeling Himalayan Railway (7,407 ft / 2,258 m).' },
    { oldName: 'Siliguri Road', aliases: ['Siliguri Town'], currentName: 'Siliguri Town (historic DHR/EBR junction)', region: 'West Bengal', note: 'Original pre-1949 Siliguri railway hub before Siliguri Junction and New Jalpaiguri (NJP) were built.' },
    { oldName: 'Pandu', currentName: 'Pandu (Guwahati)', region: 'Assam', note: 'Historic south-bank Brahmaputra wagon-ferry terminus opposite Amingaon.' },
    { oldName: 'Dacca', currentName: 'Dhaka', region: 'Bangladesh', note: 'Appears as Dacca on pre-1982 SOI and AMS sheets.' },
    { oldName: 'Chittagong', currentName: 'Chattogram', region: 'Bangladesh', note: 'Headquarters and port terminus of the Assam Bengal Railway.' },
    { oldName: 'Comilla', currentName: 'Cumilla', region: 'Bangladesh', note: 'Assam Bengal Railway main-line station.' },
    { oldName: 'Jessore', currentName: 'Jashore', region: 'Bangladesh', note: 'Eastern Bengal Railway station.' },
    { oldName: 'Bogra', currentName: 'Bogura', region: 'Bangladesh', note: 'Northern Bengal metre-gauge town.' },
    { oldName: 'Rangoon', currentName: 'Yangon', region: 'Myanmar', note: 'Appears on eastern AMS/SOI sheets.' },
    { oldName: 'Moulmein', currentName: 'Mawlamyine', region: 'Myanmar', note: 'Appears on Burma Survey sheets.' },
    { oldName: 'Akyab', currentName: 'Sittwe', region: 'Myanmar', note: 'Arakan coast port on colonial maps.' },
    { oldName: 'Lyallpur', currentName: 'Faisalabad', region: 'Pakistan', note: 'Canal-colony city founded in 1895; renamed Faisalabad in 1977.' },
    { oldName: 'Montgomery', currentName: 'Sahiwal', region: 'Pakistan', note: 'North Western Railway station; renamed Sahiwal in 1966.' },
    { oldName: 'Campbellpur', currentName: 'Attock', region: 'Pakistan', note: 'Renamed Attock in 1978.' },
  ];

  // Authentic Survey of India / AMS conventional map symbols with inline SVG swatches
  const SYMBOLS = [
    {
      id: 'sym-bg-rail', name: 'Broad Gauge Railway', group: 'Railways',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="12" x2="62" y2="12" stroke="#111" stroke-width="2.4"/><path d="M10 7v10M22 7v10M34 7v10M46 7v10M58 7v10" stroke="#111" stroke-width="1.8"/></svg>',
      desc: 'Heavy black line with cross-ticks (single or double track). Stations appear as solid black blocks marked R.S.'
    },
    {
      id: 'sym-mg-rail', name: 'Metre / Narrow Gauge Railway', group: 'Railways',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="12" x2="62" y2="12" stroke="#111" stroke-width="1.4"/><path d="M8 9v6M16 9v6M24 9v6M32 9v6M40 9v6M48 9v6M56 9v6" stroke="#111" stroke-width="1.1"/></svg>',
      desc: 'Thinner black line with shorter cross-ticks or pecked segments; often labelled M.G., N.G., or 2 ft gauge.'
    },
    {
      id: 'sym-station', name: 'Railway Station (R.S.)', group: 'Railways',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="14" x2="62" y2="14" stroke="#111" stroke-width="2"/><rect x="24" y="6" width="16" height="8" fill="#111"/><text x="43" y="10" font-size="7" fill="#111" font-family="sans-serif">R.S.</text></svg>',
      desc: 'Solid black rectangle beside the track, usually annotated “R.S.” with the station name.'
    },
    {
      id: 'sym-metalled-road', name: 'Metalled Road', group: 'Roads & Tracks',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="9" x2="62" y2="9" stroke="#b91c1c" stroke-width="1.8"/><line x1="2" y1="15" x2="62" y2="15" stroke="#b91c1c" stroke-width="1.8"/></svg>',
      desc: 'Double continuous red (or dark) parallel lines indicating an all-weather surfaced highway or trunk road.'
    },
    {
      id: 'sym-unmetalled-road', name: 'Unmetalled Road', group: 'Roads & Tracks',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="9" x2="62" y2="9" stroke="#b91c1c" stroke-width="1.5" stroke-dasharray="6 4"/><line x1="2" y1="15" x2="62" y2="15" stroke="#b91c1c" stroke-width="1.5" stroke-dasharray="6 4"/></svg>',
      desc: 'Double dashed parallel lines; passable in fair weather, may become impassable in the rains.'
    },
    {
      id: 'sym-cart-track', name: 'Cart Track', group: 'Roads & Tracks',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="12" x2="62" y2="12" stroke="#b91c1c" stroke-width="1.6" stroke-dasharray="5 3"/></svg>',
      desc: 'Single dashed red line showing a rural bullock-cart track.'
    },
    {
      id: 'sym-footpath', name: 'Footpath / Pack Track', group: 'Roads & Tracks',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="12" x2="62" y2="12" stroke="#991b1b" stroke-width="1.6" stroke-dasharray="2 4"/></svg>',
      desc: 'Dotted red or black line for hill paths, bridleways, and forest trails.'
    },
    {
      id: 'sym-contours', name: 'Contours & Form Lines', group: 'Relief & Survey',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><path d="M2 18 Q20 6 38 14 T62 8" fill="none" stroke="#8b4513" stroke-width="1.4"/><path d="M2 12 Q22 2 40 9 T62 4" fill="none" stroke="#8b4513" stroke-width="1"/></svg>',
      desc: 'Brown lines of equal elevation (typically 50 ft or 100 ft intervals on 1-inch SOI sheets, 250–500 ft on quarter-inch/AMS).'
    },
    {
      id: 'sym-trig', name: 'Triangulation Station (Δ)', group: 'Relief & Survey',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><polygon points="18,18 25,6 32,18" fill="none" stroke="#111" stroke-width="1.6"/><circle cx="25" cy="14" r="1.3" fill="#111"/><text x="36" y="16" font-size="8" fill="#111" font-family="sans-serif">4520</text></svg>',
      desc: 'Small triangle with a central dot and surveyed height (feet on older sheets, metres on metric editions).'
    },
    {
      id: 'sym-spot-height', name: 'Spot Height / Bench Mark', group: 'Relief & Survey',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><circle cx="16" cy="12" r="2.2" fill="#111"/><text x="22" y="15" font-size="8" fill="#111" font-family="sans-serif">BM 312</text></svg>',
      desc: 'Black dot with elevation number; “BM” indicates a precisely levelled bench mark.'
    },
    {
      id: 'sym-river-perennial', name: 'Perennial River / Stream', group: 'Water & Drainage',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><path d="M2 14 C16 6 28 20 44 10 C52 6 58 10 62 12" fill="none" stroke="#0284c7" stroke-width="2.6"/></svg>',
      desc: 'Continuous blue line or blue-tinted channel containing water year-round.'
    },
    {
      id: 'sym-river-dry', name: 'Dry / Seasonal Stream Bed', group: 'Water & Drainage',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><path d="M2 10 Q32 4 62 10 M2 16 Q32 10 62 16" fill="none" stroke="#333" stroke-width="1.1"/><circle cx="16" cy="12" r="0.9" fill="#333"/><circle cx="28" cy="11" r="0.9" fill="#333"/><circle cx="40" cy="12" r="0.9" fill="#333"/><circle cx="52" cy="13" r="0.9" fill="#333"/></svg>',
      desc: 'Black banks with stippled sand dots; carries water mainly during the monsoon.'
    },
    {
      id: 'sym-canal', name: 'Canal & Embankment', group: 'Water & Drainage',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="12" x2="62" y2="12" stroke="#0284c7" stroke-width="2.2"/><path d="M8 8l2 2M18 8l2 2M28 8l2 2M38 8l2 2M48 8l2 2M58 8l2 2" stroke="#333" stroke-width="1"/></svg>',
      desc: 'Straight blue channel with short hachure ticks along raised banks.'
    },
    {
      id: 'sym-marsh', name: 'Marsh / Swamp / Jhil', group: 'Water & Drainage',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><rect x="4" y="4" width="56" height="16" fill="#dbeafe" rx="2"/><path d="M12 15h10M15 15v-4M19 15v-3M34 14h12M38 14v-4M42 14v-3" stroke="#0369a1" stroke-width="1.2"/></svg>',
      desc: 'Horizontal blue dashes with grass tufts denoting wetlands, beels, or monsoon marshes.'
    },
    {
      id: 'sym-forest', name: 'Reserved / Dense Forest', group: 'Vegetation & Land Use',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><rect x="4" y="3" width="56" height="18" fill="#bbf7d0" stroke="#15803d" stroke-width="0.8" rx="2"/><text x="20" y="15" font-size="8" fill="#14532d" font-family="sans-serif">R.F.</text></svg>',
      desc: 'Green tint with tree symbols and labels such as R.F. (Reserved Forest) or Dense Jungle.'
    },
    {
      id: 'sym-tea', name: 'Tea Estate / Plantation', group: 'Vegetation & Land Use',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><rect x="4" y="3" width="56" height="18" fill="#dcfce7" stroke="#16a34a" stroke-width="0.8" stroke-dasharray="3 2" rx="2"/><text x="20" y="15" font-size="8" fill="#166534" font-family="sans-serif">T.E.</text></svg>',
      desc: 'Light green patterned block marked “T.E.” (Tea Estate), often with factory buildings and worker lines.'
    },
    {
      id: 'sym-settlement', name: 'Town / Village Settlement', group: 'Settlements & Landmarks',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><rect x="12" y="6" width="10" height="8" fill="#dc2626"/><rect x="24" y="8" width="8" height="8" fill="#dc2626"/><rect x="35" y="5" width="12" height="7" fill="#dc2626"/><rect x="40" y="14" width="9" height="5" fill="#dc2626"/></svg>',
      desc: 'Cluster of red (permanent/pucca) or black (temporary/kutcha) rectangles representing buildings and village sites.'
    },
    {
      id: 'sym-worship', name: 'Temple / Mosque / Church', group: 'Settlements & Landmarks',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><rect x="9" y="11" width="8" height="7" fill="none" stroke="#111" stroke-width="1.3"/><polygon points="8,11 13,5 18,11" fill="#111"/><path d="M29 18v-5a4 4 0 0 1 8 0v5z" fill="none" stroke="#111" stroke-width="1.3"/><path d="M51 6v12M47 10h8" stroke="#111" stroke-width="1.5"/></svg>',
      desc: 'Small pictorial icons (spire for temple, dome for mosque, cross for church) often printed in red or black.'
    },
    {
      id: 'sym-boundary', name: 'International / State / District Boundary', group: 'Boundaries',
      svg: '<svg viewBox="0 0 64 24" width="64" height="24"><line x1="2" y1="8" x2="62" y2="8" stroke="#111" stroke-width="1.8" stroke-dasharray="9 3 2 3"/><line x1="2" y1="16" x2="62" y2="16" stroke="#555" stroke-width="1.2" stroke-dasharray="5 3 1.5 3"/></svg>',
      desc: 'Heavy dash-dot lines for international or provincial borders; lighter dash-dot lines for district and tahsil borders.'
    },
  ];

  function fold(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function search(query, category) {
    const q = fold(query);
    const cat = category || 'all';
    const out = [];
    const score = (primary, secondary) => {
      if (!q) return 1;
      const p = fold(primary);
      const s = fold(secondary);
      if (p === q) return 100;
      if (p.startsWith(q)) return 80;
      if (p.includes(q)) return 60;
      if (s.includes(q)) return 35;
      return 0;
    };

    if (cat === 'all' || cat === 'abbr') {
      for (const a of ABBREVIATIONS) {
        const sc = score([a.code].concat(a.aliases || []).join(' '), a.meaning + ' ' + a.group + ' ' + a.note);
        if (sc > 0) out.push({ kind: 'abbr', score: sc, item: a });
      }
    }
    if (cat === 'all' || cat === 'names') {
      for (const n of PLACE_NAMES) {
        const sc = score([n.oldName, n.currentName].concat(n.aliases || []).join(' '), n.region + ' ' + n.note);
        if (sc > 0) out.push({ kind: 'names', score: sc, item: n });
      }
    }
    if (cat === 'all' || cat === 'symbols') {
      for (const sym of SYMBOLS) {
        const sc = score(sym.name, sym.group + ' ' + sym.desc);
        if (sc > 0) out.push({ kind: 'symbols', score: sc, item: sym });
      }
    }
    if (q) out.sort((a, b) => b.score - a.score);
    return out;
  }

  /** Explain recognized text from a cropped map spot by matching abbreviations & old place names. */
  function explainText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return { abbrs: [], names: [], cleanTerms: [] };
    const folded = fold(text);
    const tokens = folded.split(' ').filter(Boolean);
    const rawTokens = text.split(/[\s,;/()]+/).map(t => t.trim()).filter(Boolean);

    const abbrs = [];
    const seenA = new Set();
    for (const a of ABBREVIATIONS) {
      const codes = [a.code].concat(a.aliases || []);
      const matched = codes.some(c => {
        const cf = fold(c);
        if (!cf) return false;
        if (cf.length <= 2) {
          // Short abbreviations require exact token or punctuated match (e.g. "R.S.", "RS", "D.B.")
          const cNorm = c.toLowerCase().replace(/\./g, '');
          return rawTokens.some(rt => rt.toLowerCase() === c.toLowerCase() || (rt.includes('.') && rt.toLowerCase().replace(/\./g, '') === cNorm) || (cNorm.length >= 2 && rt.toUpperCase() === cNorm.toUpperCase()));
        }
        return tokens.includes(cf) || folded.includes(' ' + cf + ' ') || folded === cf || folded.startsWith(cf + ' ') || folded.endsWith(' ' + cf);
      });
      if (matched && !seenA.has(a.code)) {
        seenA.add(a.code);
        abbrs.push(a);
      }
    }

    const names = [];
    const seenN = new Set();
    for (const n of PLACE_NAMES) {
      const candidates = [n.oldName, n.currentName].concat(n.aliases || []);
      const matched = candidates.some(c => {
        const cf = fold(c);
        return cf.length >= 4 && folded.includes(cf);
      });
      if (matched && !seenN.has(n.oldName)) {
        seenN.add(n.oldName);
        names.push(n);
      }
    }

    // Extract likely place-name tokens (strip numbers & known abbreviations)
    const abbrSet = new Set(abbrs.flatMap(a => [a.code].concat(a.aliases || []).map(fold)));
    const cleanTerms = rawTokens
      .filter(t => !/^\d+[.,\d]*$/.test(t) && !abbrSet.has(fold(t)) && fold(t).length >= 3);

    return { abbrs, names, cleanTerms };
  }

  /** Lightweight color/visual cue detector for a cropped Survey of India / AMS map spot. */
  function analyzeCropVisuals(imageData) {
    if (!imageData || !imageData.data || !imageData.width || !imageData.height) return [];
    const d = imageData.data;
    const total = imageData.width * imageData.height;
    if (total < 16) return [];
    let blue = 0, green = 0, red = 0, brown = 0, dark = 0;
    const step = Math.max(1, Math.floor(total / 8000));
    let sampled = 0;
    for (let p = 0; p < total; p += step) {
      const i = p * 4;
      const r = d[i], g = d[i + 1], b = d[i + 2];
      sampled++;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max - min;
      if (max < 85 && sat < 35) { dark++; continue; }
      if (sat < 22) continue;
      if (b > r + 18 && b >= g) blue++;
      else if (g > r + 10 && g > b + 6) green++;
      else if (r > g + 35 && r > b + 35 && g < 130) red++;
      else if (r > b + 20 && g > b + 8 && r >= g && r < 210 && g < 175) brown++;
    }
    if (!sampled) return [];
    const cues = [];
    if (blue / sampled > 0.025) cues.push({ label: 'Blue hydrology (river, stream, canal, or marsh)', symbolId: 'sym-river-perennial' });
    if (green / sampled > 0.08) cues.push({ label: 'Green vegetation tint (Reserved Forest or Tea Estate)', symbolId: 'sym-forest' });
    if (red / sampled > 0.015) cues.push({ label: 'Red line/block ink (metalled road, cart track, or permanent settlement)', symbolId: 'sym-metalled-road' });
    if (brown / sampled > 0.04) cues.push({ label: 'Brown relief lines (contours or hill shading)', symbolId: 'sym-contours' });
    if (dark / sampled > 0.03) cues.push({ label: 'Heavy black linework (railway track, boundary, or printed place label)', symbolId: 'sym-bg-rail' });
    return cues.map(c => Object.assign({}, c, { symbol: SYMBOLS.find(s => s.id === c.symbolId) || null }));
  }

  const api = {
    ABBREVIATIONS,
    PLACE_NAMES,
    SYMBOLS,
    search,
    explainText,
    analyzeCropVisuals,
    fold,
  };
  G.RIM_INDEX = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
