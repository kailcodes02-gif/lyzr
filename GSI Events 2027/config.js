// Partner Events 2027 settings. Reload the page after saving.
window.LZ_CONFIG = {
  title: 'Partner Events 2027',
  subtitle: 'Lyzr GSI & partner events · who is going, why, and what we will do there',

  // Microsoft sign-in: the "Lyzr MS UI" Entra app (single tenant, Lyzr only). Its SPA redirect
  // URIs must include this page's address, e.g. https://lyzr.kailash-gm.com/gsi-events_2027/
  msClientId: 'cd569c2f-9121-4a99-8ba0-691c6df81cbd',
  msTenantId: '4b1018eb-9480-4542-89d0-4e6233aba226',

  // The shared plan lives behind the site's API (functions/api/ev27 → Supabase).
  apiBase: '/api/ev27/',
  // How often (seconds) the page pulls teammates' changes.
  pollSeconds: 20,

  // The core team and the four main owners are kept in the database (Team tab);
  // the first list is seeded by migration 040.

  stages: [
    { key: '', label: 'Not reviewed' },
    { key: 'considering', label: 'Considering' },
    { key: 'going', label: 'Going' },
    { key: 'booked', label: 'Booked' },
    { key: 'done', label: 'Done' },
    { key: 'skipped', label: 'Skipping' }
  ],

  // What Lyzr can do at an event. Keep the keys; labels and hints can change.
  activities: [
    { key: 'attend', label: 'Just attend', hint: 'Someone goes and walks the floor. No paid presence.' },
    { key: 'meetings', label: '1:1 meetings', hint: 'Pre-booked meetings with partners or clients' },
    { key: 'sponsor', label: 'Sponsor', hint: 'Paid sponsorship at any level' },
    { key: 'booth', label: 'Booth', hint: 'Stand, table or demo pod' },
    { key: 'speaker', label: 'Speaker', hint: 'Our own talk, keynote or fireside' },
    { key: 'panel', label: 'Panel speaker', hint: 'A seat on a panel discussion' },
    { key: 'side', label: 'Side event', hint: 'We host a dinner, roundtable or party around it' },
    { key: 'campaign', label: 'Marketing campaign', hint: 'Ask marketing for ads, email, social or PR around the event' }
  ],

  sponsorStatuses: ['Exploring', 'Quote requested', 'Negotiating', 'Signed', 'Paid', 'Dropped'],
  speakerFormats: ['Talk', 'Keynote', 'Fireside chat', 'Workshop', 'Demo', 'Startup pitch'],
  speakerStatuses: ['Idea', 'Applied (CFP)', 'Invited', 'Confirmed', 'Declined'],
  sideFormats: ['CXO dinner', 'Roundtable', 'Breakfast', 'Party / reception', 'Workshop', 'Partner meeting suite'],
  sideStatuses: ['Idea', 'Planning', 'Venue booked', 'Invites out', 'Done', 'Dropped'],
  campaignStatuses: ['Requested', 'Approved', 'In progress', 'Live', 'Done', 'Not now'],
  campaignChannels: ['LinkedIn ads', 'Email', 'Social (organic)', 'PR', 'Partner co-marketing', 'Landing page', 'WhatsApp / SMS', 'Event app / listing'],

  // ---------------- Lyzr-hosted events ----------------
  // Goal: at least one event we host, every month, in every region below.
  hostedPerMonth: 1,
  hostFormats: [
    { key: 'sail', label: 'Sailboat / yacht sail', hint: '2–3 hours on the water, 12–20 guests, sunset slot' },
    { key: 'roundtable', label: 'Closed-door roundtable', hint: '10–15 CXOs, one topic, Chatham House rules' },
    { key: 'dinner', label: 'CXO dinner', hint: 'Private room, 12–20 guests' },
    { key: 'majlis', label: 'Majlis / iftar evening', hint: 'Gulf: Ramadan iftar or a winter majlis' },
    { key: 'side', label: 'Side event at a conference', hint: 'Evening or breakfast around a conference our guests already attend' },
    { key: 'breakfast', label: 'Breakfast briefing', hint: '60–90 minutes before the working day' },
    { key: 'workshop', label: 'Hands-on workshop', hint: 'Build an agent in two hours, partner engineers in the room' }
  ],
  hostedStatuses: ['Idea', 'Planning', 'Venue booked', 'Invites out', 'Done', 'Dropped'],

  // Each region: where we host, which events in the data count as "nearby" for side events,
  // and the suggested format and city for each month (Jan → Dec). Change freely.
  hostRegions: [
    { key: 'us-east', label: 'US East coast', eventRegion: 'North America', default: true,
      cities: ['New York', 'Boston', 'Washington', 'Philadelphia', 'Miami', 'Orlando', 'Atlanta', 'Teaneck', 'Chicago', 'Toronto'],
      months: [['sail', 'Miami'], ['sail', 'Miami'], ['sail', 'Miami'], ['dinner', 'New York'], ['sail', 'New York'], ['sail', 'New York'],
        ['sail', 'Boston'], ['sail', 'Boston'], ['sail', 'New York'], ['sail', 'New York'], ['dinner', 'New York'], ['sail', 'Miami']] },
    { key: 'us-west', label: 'US West coast', eventRegion: 'North America',
      cities: ['San Francisco', 'San Jose', 'Santa Clara', 'Palo Alto', 'Mountain View', 'Las Vegas', 'Seattle', 'Los Angeles', 'San Diego', 'Anaheim'],
      months: [['dinner', 'San Francisco'], ['sail', 'San Diego'], ['sail', 'San Diego'], ['sail', 'San Francisco'], ['sail', 'San Francisco'], ['sail', 'San Francisco'],
        ['sail', 'San Francisco'], ['sail', 'San Francisco'], ['sail', 'San Francisco'], ['sail', 'San Francisco'], ['dinner', 'Seattle'], ['dinner', 'San Francisco']] },
    { key: 'india', label: 'India', eventRegion: 'India',
      cities: ['Mumbai', 'Bengaluru', 'New Delhi', 'Gurugram', 'Hyderabad', 'Chennai', 'Pune', 'Jaipur', 'Noida'],
      months: [['roundtable', 'Mumbai'], ['roundtable', 'Bengaluru'], ['roundtable', 'Mumbai'], ['roundtable', 'Bengaluru'], ['roundtable', 'Mumbai'], ['roundtable', 'Bengaluru'],
        ['roundtable', 'Mumbai'], ['roundtable', 'Bengaluru'], ['roundtable', 'Mumbai'], ['roundtable', 'Bengaluru'], ['roundtable', 'Mumbai'], ['roundtable', 'Bengaluru']] },
    { key: 'gulf', label: 'Gulf (UAE & KSA)', eventRegion: 'Middle East',
      cities: ['Dubai', 'Abu Dhabi', 'Riyadh', 'Doha', 'Jeddah'],
      months: [['sail', 'Dubai'], ['majlis', 'Dubai'], ['majlis', 'Riyadh'], ['sail', 'Dubai'], ['roundtable', 'Riyadh'], ['roundtable', 'Dubai'],
        ['roundtable', 'Dubai'], ['roundtable', 'Riyadh'], ['roundtable', 'Riyadh'], ['sail', 'Dubai'], ['sail', 'Abu Dhabi'], ['sail', 'Dubai']] },
    { key: 'europe', label: 'UK & Europe', eventRegion: 'Europe & UK',
      cities: ['London', 'Paris', 'Amsterdam', 'Berlin', 'Munich', 'Frankfurt', 'Barcelona', 'Madrid', 'Milan', 'Zurich', 'Dublin', 'Lisbon', 'Copenhagen', 'Stockholm', 'Davos', 'Cannes', 'Monaco'],
      months: [['dinner', 'London'], ['dinner', 'London'], ['roundtable', 'Amsterdam'], ['dinner', 'London'], ['sail', 'London'], ['sail', 'London'],
        ['sail', 'London'], ['sail', 'London'], ['sail', 'London'], ['dinner', 'Paris'], ['dinner', 'London'], ['dinner', 'London']] },
    { key: 'apac', label: 'APAC, Japan & ANZ', eventRegion: ['APAC', 'Japan', 'ANZ'],
      cities: ['Singapore', 'Sydney', 'Melbourne', 'Tokyo', 'Hong Kong', 'Jakarta', 'Kuala Lumpur', 'Bangkok', 'Manila', 'Seoul', 'Gold Coast', 'Chiba (Makuhari)'],
      months: [['sail', 'Sydney'], ['sail', 'Sydney'], ['roundtable', 'Singapore'], ['sail', 'Singapore'], ['roundtable', 'Tokyo'], ['sail', 'Singapore'],
        ['roundtable', 'Singapore'], ['sail', 'Singapore'], ['roundtable', 'Singapore'], ['roundtable', 'Tokyo'], ['sail', 'Sydney'], ['sail', 'Sydney']] }
  ],
  // Notes the suggestions show for a region and month ("*" = every month).
  hostNotes: {
    'gulf-2': 'Ramadan falls around mid-February to early March 2027 (check dates): host an iftar or suhoor majlis.',
    'gulf-3': 'Ramadan ends around early March 2027: an iftar majlis early in the month, or a post-Eid dinner.',
    'gulf-6': 'Summer heat: keep it indoors. Many leaders travel in July and August.',
    'gulf-7': 'Summer: many leaders are away; a small indoor roundtable for those in town.',
    'us-east-1': 'Winter: sail from Miami (Biscayne Bay) instead of New York.',
    'us-east-7': 'Peak sailing season in Boston harbour.',
    'us-west-2': 'Winter: San Diego bay is warmer than the SF Bay.',
    'apac-1': 'Australian summer: Sydney harbour at sunset.',
    'india-*': 'Closed-door rooms, alternating Mumbai and Bengaluru; partner-co-hosted (GSI or hyperscaler) rooms fill fastest.',
    'europe-5': 'Thames boat season runs May to September.'
  }
};
