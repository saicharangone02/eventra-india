import { env } from '../config/env.js';

const POSITIVE_WORDS = [
  'amazing', 'awesome', 'brilliant', 'excellent', 'fantastic', 'great', 'helpful',
  'insightful', 'inspiring', 'love', 'loved', 'smooth', 'seamless', 'top', 'valuable',
  'well-organized', 'wonderful', 'phenomenal', 'impressive', 'clear', 'engaging'
];

const CONSTRUCTIVE_WORDS = [
  'audio', 'bad', 'boring', 'crowded', 'delay', 'delayed', 'difficult', 'expensive',
  'hard', 'issue', 'lag', 'late', 'long', 'missing', 'noise', 'noisy', 'poor',
  'problem', 'rushed', 'short', 'slow', 'unclear', 'wifi', 'crowding'
];

const THEME_KEYWORDS = {
  'Speakers & Content': ['speaker', 'keynote', 'talk', 'session', 'panel', 'workshop', 'content', 'demo'],
  'Networking & Community': ['network', 'networking', 'people', 'community', 'connect', 'match', 'meet'],
  'Venue & AV': ['venue', 'room', 'stage', 'audio', 'mic', 'screen', 'sound', 'wifi', 'stream', 'lighting'],
  'Schedule & Pacing': ['schedule', 'time', 'timing', 'break', 'track', 'agenda', 'late', 'pace'],
  'Value & Pricing': ['price', 'ticket', 'worth', 'value', 'vip', 'cost', 'expensive', 'free']
};

function tokenize(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s+#.-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];

function stripJsonFences(raw = '') {
  return String(raw)
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function getCleanGeminiKey() {
  return String(env.geminiApiKey || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
}

async function callExternalLLM(systemPrompt, userPromptOrHistory, expectJson = false) {
  const apiKey = getCleanGeminiKey();
  if (apiKey) {
    const contents = Array.isArray(userPromptOrHistory)
      ? userPromptOrHistory.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(m.text || m.content || '') }]
        }))
      : [{ role: 'user', parts: [{ text: String(userPromptOrHistory || '') }] }];

    for (const model of GEMINI_MODELS) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const body = {
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: expectJson ? 0.35 : 0.65,
            ...(expectJson ? { responseMimeType: 'application/json' } : {})
          }
        };
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        if (res.ok) {
          const data = await res.json();
          const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (text) {
            if (expectJson) {
              return JSON.parse(stripJsonFences(text));
            }
            return text.trim();
          }
        } else {
          const errText = await res.text().catch(() => '');
          console.warn(`[AI] ${model} failed (${res.status}): ${errText.slice(0, 220)}`);
        }
      } catch (err) {
        console.warn(`[AI] ${model} exception:`, err.message);
      }
    }
  }

  if (env.openaiApiKey) {
    try {
      const messages = Array.isArray(userPromptOrHistory)
        ? [
            { role: 'system', content: systemPrompt },
            ...userPromptOrHistory.map((m) => ({
              role: m.role === 'model' ? 'assistant' : m.role,
              content: String(m.text || m.content || '')
            }))
          ]
        : [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: String(userPromptOrHistory || '') }
          ];
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.openaiApiKey}`
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages,
          response_format: expectJson ? { type: 'json_object' } : undefined
        })
      });
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content;
        if (text) {
          return expectJson ? JSON.parse(stripJsonFences(text)) : text.trim();
        }
      }
    } catch (err) {
      console.warn('[AI] OpenAI exception:', err.message);
    }
  }

  return null;
}

export function getAIEngineStatus() {
  if (getCleanGeminiKey()) return { provider: 'Gemini 3.8 Flash Live', mode: 'live' };
  if (env.openaiApiKey) return { provider: 'OpenAI GPT-4o Mini Live', mode: 'live' };
  return { provider: 'Eventra Local Intelligence Engine', mode: 'local' };
}

export async function generateEventBlueprint({
  concept,
  category = 'AI & Tech',
  mode = 'in-person',
  audience = 'Technology Leaders, Founders & Engineers',
  capacity = 400,
  budget = 650000
}) {
  const llmResult = await callExternalLLM(
    'You are Eventra AI Event Architect for Indian in-person conferences and live venue shows. Return valid JSON only.',
    `Design a full in-person venue event blueprint in INR for concept="${concept}", category="${category}", mode="in-person", audience="${audience}", capacity=${capacity}, budget=${budget}. Return keys: title, tagline, description, tags (array), highlights (array), riskChecklist (array), promoCode ({code, discountPercent}), ticketTiers (array of {name, description, price, capacity, perks, color}), agenda (array of {title, speakerName, speakerRole, track, room, startTime, endTime, description, tags}), financialForecast ({estimatedRevenue, estimatedCost, projectedROI}).`,
    true
  );

  if (llmResult && llmResult.title && Array.isArray(llmResult.ticketTiers)) {
    return { ...llmResult, engine: getAIEngineStatus().provider };
  }

  const cleanConcept = (concept || 'India Innovation & Enterprise Summit').trim();
  const lowerConcept = cleanConcept.toLowerCase();

  // Smart NLP extraction from 1-prompt text (e.g. "2-day Tech & Design Summit in Mumbai for 500 attendees with Student and VIP passes")
  const cityMatch = lowerConcept.match(/\b(mumbai|bengaluru|bangalore|new delhi|delhi|hyderabad|pune|chennai|kolkata|ahmedabad)\b/);
  const resolvedCityRaw = cityMatch ? cityMatch[1] : 'Bengaluru';
  const cityVenueMap = {
    mumbai: { city: 'Mumbai', venueName: 'Jio World Convention Centre, BKC', address: 'G Block BKC, Bandra Kurla Complex, Mumbai 400098' },
    bengaluru: { city: 'Bengaluru', venueName: 'BIEC Convention Centre', address: '10th Mile, Tumkur Road, Bengaluru 562123' },
    bangalore: { city: 'Bengaluru', venueName: 'BIEC Convention Centre', address: '10th Mile, Tumkur Road, Bengaluru 562123' },
    'new delhi': { city: 'New Delhi', venueName: 'Bharat Mandapam, Pragati Maidan', address: 'Pragati Maidan, New Delhi 110001' },
    delhi: { city: 'New Delhi', venueName: 'Bharat Mandapam, Pragati Maidan', address: 'Pragati Maidan, New Delhi 110001' },
    hyderabad: { city: 'Hyderabad', venueName: 'HITEX Exhibition Centre', address: 'Izzat Nagar, Madhapur, Hyderabad 500084' },
    pune: { city: 'Pune', venueName: 'JW Marriott Convention Hall', address: 'Senapati Bapat Road, Pune 411053' },
    chennai: { city: 'Chennai', venueName: 'Chennai Trade Centre', address: 'Nandambakkam, Chennai 600089' }
  };
  const venueInfo = cityVenueMap[resolvedCityRaw] || {
    city: resolvedCityRaw.replace(/\b\w/g, (c) => c.toUpperCase()),
    venueName: `${resolvedCityRaw.replace(/\b\w/g, (c) => c.toUpperCase())} Convention Centre`,
    address: 'Central Business District, India'
  };

  const capMatch = lowerConcept.match(/(\d{2,5})\s*(attendees|guests|people|delegates|seats)/);
  const baseCap = Math.max(40, capMatch ? Number(capMatch[1]) : Number(capacity) || 400);
  const daysMatch = lowerConcept.match(/(\d+)\s*[- ]?day/);
  const durationDays = daysMatch ? Math.max(1, Math.min(5, Number(daysMatch[1]))) : 1;

  const resolvedCategory = lowerConcept.includes('design')
    ? 'Design & Creative'
    : lowerConcept.includes('music') || lowerConcept.includes('concert')
      ? 'Music & Culture'
      : lowerConcept.includes('health') || lowerConcept.includes('med')
        ? 'Health & Science'
        : lowerConcept.includes('startup') || lowerConcept.includes('founder') || lowerConcept.includes('vc')
          ? 'Startup & VC'
          : category;

  const hasStudentPass = lowerConcept.includes('student');
  const baseBudget = Math.max(50000, Number(budget) || baseCap * 1400);
  const unitBreakEven = Math.round(baseBudget / Math.max(1, baseCap * 0.7));
  const standardPrice = Math.max(999, Math.min(14999, Math.round(unitBreakEven * 1.45)));
  const earlyBirdPrice = hasStudentPass ? Math.max(399, Math.round(standardPrice * 0.45)) : Math.max(499, Math.round(standardPrice * 0.72));
  const vipPrice = Math.round(standardPrice * 2.25);

  const earlyCap = Math.round(baseCap * 0.25);
  const genCap = Math.round(baseCap * 0.55);
  const vipCap = Math.max(10, baseCap - earlyCap - genCap);

  const title = cleanConcept.length > 56
    ? `${cleanConcept.slice(0, 52).trim()} Edition`
    : cleanConcept.replace(/\bfor \d+.*$/i, '').trim() || 'India Innovation & Enterprise Summit 2026';

  const tagline = `${durationDays}-day premier gathering in ${venueInfo.city} for ${baseCap} delegates covering ${resolvedCategory}.`;
  const description = `${title} brings together ${audience.toLowerCase()} at ${venueInfo.venueName}, ${venueInfo.city}. Across ${durationDays} curated day${durationDays > 1 ? 's' : ''}, attendees experience keynote talks, technical deep dives, exhibitor showcases, and live interactive audience sessions.`;

  const ticketTiers = [
    {
      name: hasStudentPass ? 'Student & Emerging Builder Pass' : 'Early Bird Delegate',
      description: hasStudentPass
        ? 'Subsidized student & academic entry with full keynote and expo access.'
        : 'Limited launch allocation with full main-stage access.',
      price: earlyBirdPrice,
      capacity: earlyCap,
      perks: ['All Keynote Sessions', 'Expo Floor Access', 'Digital Certificate'],
      color: 'emerald'
    },
    {
      name: 'Standard Conference Pass',
      description: 'Complete access to all tracks, hands-on workshops, and partner pavilion.',
      price: standardPrice,
      capacity: genCap,
      perks: ['All Tracks & Workshops', 'Partner Pavilion & Lunch', 'Digital QR Pass', 'Live Polls & Q&A'],
      color: 'emerald'
    },
    {
      name: 'Executive VIP Pass',
      description: 'Reserved front-row seating, speaker dinner, and private executive lounge.',
      price: vipPrice,
      capacity: vipCap,
      perks: ['Executive Lounge & Dining', 'Speaker Roundtable', 'Priority QR Check-In', 'Front-Row Reserved Seating'],
      color: 'amber'
    }
  ];

  const agenda = [
    {
      title: `Opening Keynote: Scaling ${cleanConcept} in India`,
      speakerName: 'Dr. Vikramaditya Rao',
      speakerRole: 'Chief Technology Officer, BharatCloud',
      track: 'Main Stage',
      room: 'Grand Convention Hall',
      startTime: '09:30',
      endTime: '10:30',
      description: `Strategic perspective on ${cleanConcept} adoption and growth across ${category}.`,
      tags: ['Keynote', 'Strategy', category]
    },
    {
      title: `Engineering Deep Dive: Production Systems in ${category}`,
      speakerName: 'Ananya Krishnan',
      speakerRole: 'VP of Engineering, FinStack India',
      track: 'Engineering Track',
      room: 'Hall 2 Auditorium',
      startTime: '10:45',
      endTime: '11:45',
      description: 'Architecture walkthrough covering reliability, throughput, and operational governance.',
      tags: ['Engineering', 'Architecture', 'Case Study']
    },
    {
      title: 'Leadership Panel: Enterprise Adoption & Governance',
      speakerName: 'Priya Nair & Panel',
      speakerRole: 'Managing Partner, Malabar Ventures',
      track: 'Leadership Track',
      room: 'Executive Forum',
      startTime: '13:00',
      endTime: '14:00',
      description: 'Insights from founders and enterprise executives scaling resilient teams.',
      tags: ['Leadership', 'Panel', 'Growth']
    },
    {
      title: `Applied Workshop: ${cleanConcept} Implementation`,
      speakerName: 'Siddharth Verma',
      speakerRole: 'Principal Solutions Architect',
      track: 'Engineering Track',
      room: 'Workshop Studio C',
      startTime: '14:15',
      endTime: '15:30',
      description: 'Practical implementation session with architecture templates and live Q&A.',
      tags: ['Workshop', 'Practical', 'AI']
    },
    {
      title: 'Curated Peer Networking & Closing Fireside',
      speakerName: 'Rohan Kulkarni',
      speakerRole: 'Program Director',
      track: 'Main Stage',
      room: 'Grand Atrium',
      startTime: '16:00',
      endTime: '17:30',
      description: 'Structured peer introductions and closing executive reflections.',
      tags: ['Networking', 'Fireside', 'Community']
    }
  ];

  const estimatedRevenue = Math.round(
    (earlyBirdPrice * earlyCap * 0.95) +
    (standardPrice * genCap * 0.85) +
    (vipPrice * vipCap * 0.8)
  );
  const projectedROI = Math.round(((estimatedRevenue - baseBudget) / baseBudget) * 100);

  const riskChecklist = [
    'Dedicated QR fast-track lanes with offline check-in cache',
    'Speaker presentation pre-check 24 hours ahead with dual-display backup',
    'Automated room capacity notifications at 85% occupancy threshold',
    'Accessible seating, medical desk coordination, and GST invoice compliance'
  ];

  const highlights = [
    `Projected ${projectedROI}% ROI across ${Math.round(baseCap * 0.86)} expected delegates`,
    'Three-tier INR pricing calibrated to regional market demand',
    'Conflict-free dual-track schedule with curated peer matching'
  ];

  return {
    title,
    tagline,
    description,
    category: resolvedCategory,
    durationDays,
    capacity: baseCap,
    venue: {
      name: venueInfo.venueName,
      city: venueInfo.city,
      country: 'India',
      address: venueInfo.address
    },
    tags: [resolvedCategory.split(' ')[0], venueInfo.city, mode, 'India', '2026'],
    highlights,
    riskChecklist,
    promoCode: { code: 'INDIA20', discountPercent: 20 },
    ticketTiers,
    agenda,
    financialForecast: {
      estimatedRevenue,
      estimatedCost: baseBudget,
      projectedROI
    },
    engine: getAIEngineStatus().provider
  };
}

export function analyzeDynamicPricing(event) {
  const tiers = event.ticketTiers || [];
  const totalCapacity = tiers.reduce((s, t) => s + t.capacity, 0) || 1;
  const totalSold = tiers.reduce((s, t) => s + t.sold, 0);
  const fillRate = totalSold / totalCapacity;
  const daysToEvent = Math.max(
    0,
    Math.ceil((new Date(event.startDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  );

  let multiplier = 1.0;
  let strategy = 'Balanced Equilibrium';
  let rationale = 'Ticket velocity aligns steadily with capacity timeline.';

  if (fillRate >= 0.8) {
    multiplier = 1.22;
    strategy = 'High-Demand Surge';
    rationale = `Event is ${Math.round(fillRate * 100)}% sold. Raising remaining inventory by +22% maximizes yield without stalling sell-out.`;
  } else if (fillRate >= 0.55 && daysToEvent <= 21) {
    multiplier = 1.12;
    strategy = 'Pre-Event Acceleration';
    rationale = `Strong ${Math.round(fillRate * 100)}% fill with ${daysToEvent} days left supports a +12% late-stage tier uplift.`;
  } else if (fillRate < 0.3 && daysToEvent <= 14) {
    multiplier = 0.85;
    strategy = 'Flash Conversion Boost';
    rationale = `With ${daysToEvent} days remaining and ${Math.round(fillRate * 100)}% fill, a -15% flash incentive accelerates volume.`;
  } else if (fillRate < 0.2 && daysToEvent > 25) {
    multiplier = 0.92;
    strategy = 'Early Momentum Catalyst';
    rationale = 'Introduce targeted early-bird discount codes to ignite social proof and referral velocity.';
  }

  const tierRecommendations = tiers.map((tier) => {
    const tierFill = tier.capacity ? tier.sold / tier.capacity : 0;
    const tierMult = tierFill > 0.85 ? Math.max(multiplier, 1.2) : multiplier;
    const suggestedPrice = tier.price === 0 ? 0 : Math.max(15, Math.round(tier.price * tierMult));
    const remaining = Math.max(0, tier.capacity - tier.sold);
    const currentProjected = remaining * tier.price;
    const optimizedProjected = remaining * suggestedPrice;
    return {
      tierId: tier._id,
      name: tier.name,
      currentPrice: tier.price,
      suggestedPrice,
      fillPercent: Math.round(tierFill * 100),
      remaining,
      revenueDelta: optimizedProjected - currentProjected
    };
  });

  const currentRevenue = tiers.reduce((s, t) => s + t.sold * t.price, 0);
  const potentialUplift = tierRecommendations.reduce((s, t) => s + t.revenueDelta, 0);
  const predictedSellOutDays = fillRate > 0.05
    ? Math.max(1, Math.round(((1 - fillRate) / Math.max(0.02, fillRate)) * Math.max(3, 30 - daysToEvent)))
    : Math.max(14, daysToEvent);

  return {
    eventId: event._id,
    eventTitle: event.title,
    fillPercent: Math.round(fillRate * 100),
    daysToEvent,
    strategy,
    rationale,
    recommendedMultiplier: multiplier,
    currentRevenue,
    potentialUplift,
    predictedSellOutDays,
    demandScore: Math.min(99, Math.max(42, Math.round(55 + fillRate * 40 + (daysToEvent < 30 ? 8 : 0)))),
    tierRecommendations,
    engine: getAIEngineStatus().provider
  };
}

export function buildPersonalizedItinerary({ event, user }) {
  const userTokens = new Set([
    ...tokenize((user?.interests || []).join(' ')),
    ...tokenize((user?.skills || []).join(' ')),
    ...tokenize(user?.title || '')
  ]);

  const scored = (event.agenda || []).map((session) => {
    const sessionTokens = tokenize(
      `${session.title} ${session.description} ${session.track} ${(session.tags || []).join(' ')}`
    );
    const matchedKeywords = [...new Set(sessionTokens.filter((t) => userTokens.has(t)))];
    const baseScore = session.track === 'Main Stage' ? 68 : 58;
    const matchScore = Math.min(99, baseScore + matchedKeywords.length * 14);
    return {
      ...session.toObject?.() || session,
      matchScore,
      matchedKeywords: matchedKeywords.length ? matchedKeywords : [session.track]
    };
  });

  // Sort by startTime then matchScore, resolving direct time collisions
  scored.sort((a, b) => a.startTime.localeCompare(b.startTime) || b.matchScore - a.matchScore);

  const selected = [];
  const conflictsResolved = [];
  for (const item of scored) {
    const clash = selected.find((s) => !(item.endTime <= s.startTime || item.startTime >= s.endTime));
    if (!clash) {
      selected.push(item);
    } else if (item.matchScore > clash.matchScore) {
      const idx = selected.indexOf(clash);
      selected[idx] = item;
      conflictsResolved.push({ kept: item.title, skipped: clash.title, slot: `${item.startTime}-${item.endTime}` });
    } else {
      conflictsResolved.push({ kept: clash.title, skipped: item.title, slot: `${item.startTime}-${item.endTime}` });
    }
  }

  return {
    eventTitle: event.title,
    sessions: selected,
    conflictsResolved,
    engine: getAIEngineStatus().provider
  };
}

export function findNetworkingMatches({ currentUser, candidates }) {
  const myInterests = new Set((currentUser.interests || []).map((x) => x.toLowerCase()));
  const mySkills = new Set((currentUser.skills || []).map((x) => x.toLowerCase()));

  const matches = candidates
    .filter((c) => String(c._id) !== String(currentUser._id) && c.networkingOptIn !== false)
    .map((candidate) => {
      const theirInterests = (candidate.interests || []).map((x) => x.toLowerCase());
      const theirSkills = (candidate.skills || []).map((x) => x.toLowerCase());

      const sharedInterests = theirInterests.filter((i) => myInterests.has(i));
      const sharedSkills = theirSkills.filter((s) => mySkills.has(s));
      const complementarySkills = theirSkills.filter((s) => !mySkills.has(s)).slice(0, 2);

      const rawScore = 54 + sharedInterests.length * 15 + sharedSkills.length * 10 + (candidate.role === 'vendor' ? 6 : 4);
      const compatibility = Math.min(98, rawScore);

      const topic = sharedInterests[0] || sharedSkills[0] || candidate.title || 'event innovation';
      const icebreaker = `Hi ${candidate.name.split(' ')[0]}! Noticed we share an interest in ${topic}. Would love to swap notes on ${complementarySkills[0] || 'upcoming sessions'}!`;

      return {
        user: {
          _id: candidate._id,
          name: candidate.name,
          title: candidate.title || 'Community Member',
          organization: candidate.organization || 'Independent',
          role: candidate.role,
          interests: candidate.interests || [],
          skills: candidate.skills || []
        },
        compatibility,
        sharedTopics: [...new Set([...sharedInterests, ...sharedSkills])],
        complementarySkills,
        icebreaker
      };
    })
    .sort((a, b) => b.compatibility - a.compatibility)
    .slice(0, 8);

  return matches;
}

export function analyzeSentiment(text = '', rating = null) {
  const tokens = tokenize(text);
  let posHits = 0;
  let negHits = 0;

  for (const t of tokens) {
    if (POSITIVE_WORDS.includes(t)) posHits += 1;
    if (CONSTRUCTIVE_WORDS.includes(t)) negHits += 1;
  }

  let score = 0.65 + posHits * 0.1 - negHits * 0.15;
  if (typeof rating === 'number') {
    score = score * 0.45 + (rating / 5) * 0.55;
  }
  score = Math.max(0.1, Math.min(0.99, Number(score.toFixed(2))));

  let label = 'neutral';
  if (score >= 0.68) label = 'positive';
  else if (score < 0.48) label = 'constructive';

  const themes = [];
  const lower = text.toLowerCase();
  for (const [theme, kws] of Object.entries(THEME_KEYWORDS)) {
    if (kws.some((kw) => lower.includes(kw))) {
      themes.push(theme);
    }
  }
  if (!themes.length) themes.push('Overall Experience');

  return { label, score, themes };
}

export function naturalLanguageSearch({ query = '', events = [] }) {
  const q = query.toLowerCase().trim();
  const tokens = tokenize(q);

  const wantsInPerson = q.includes('in-person') || q.includes('venue') || q.includes('offline');
  const wantsFreeOrBudget = q.includes('free') || q.includes('cheap') || q.includes('budget') || q.includes('under');

  const ranked = events.map((ev) => {
    const haystack = `${ev.title} ${ev.tagline} ${ev.description} ${ev.category} ${ev.venue?.city || ''} ${ev.venue?.name || ''} ${(ev.tags || []).join(' ')}`.toLowerCase();
    let score = 10;
    const reasons = [];

    for (const token of tokens) {
      if (haystack.includes(token)) {
        score += 18;
        reasons.push(`Matches "${token}"`);
      }
    }
    if (wantsInPerson) {
      score += 22;
      reasons.push('In-person venue access');
    }
    const minPrice = Math.min(...(ev.ticketTiers || []).map((t) => t.price), 999999);
    if (wantsFreeOrBudget && minPrice <= 1500) {
      score += 20;
      reasons.push(minPrice === 0 ? 'Complimentary entry' : `Accessible entry from ₹${minPrice.toLocaleString('en-IN')}`);
    }
    if (ev.featured) score += 5;

    return {
      event: ev,
      relevanceScore: Math.min(99, score),
      reasons: [...new Set(reasons)].slice(0, 3)
    };
  });

  return ranked
    .filter((r) => (tokens.length === 0 ? true : r.relevanceScore >= 25))
    .sort((a, b) => b.relevanceScore - a.relevanceScore);
}

export async function copilotChat({ message, history = [], user, contextSummary }) {
  const cleanHistory = Array.isArray(history)
    ? history
        .filter((h) => h && (h.text || h.content))
        .slice(-8)
        .map((h) => ({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          text: String(h.text || h.content)
        }))
    : [];

  const conversationTurns = [
    ...cleanHistory,
    { role: 'user', text: String(message || '').trim() }
  ];

  const roleLabel = user?.role || 'guest';
  const llmJson = await callExternalLLM(
    `You are the Eventra India Problem-Solving Concierge & Operations Assistant for ONE signed-in user session.
Active Identity: ${user ? `${user.name} (role: ${roleLabel})` : 'Guest Visitor (unauthenticated)'}.
Live Scoped Database Context (INR, IST): ${JSON.stringify(contextSummary)}.
Platform Rules & Exact Workflows:
- Events are strictly IN-PERSON venue events across India. Booking stops as soon as an event starts (startDate reached); ended events (endDate reached) are completed/hidden from active booking. Max 4 seats/passes per user per event.
- Payments: Razorpay Checkout in INR; UPI & Card transactions are capped at ₹1,00,000 per RBI rules (NetBanking works above ₹1,00,000). On-location counter bookings also support Cash (starts Pending until ground staff confirms Cash Paid -> QR issued).
- Refunds: Cancelling a confirmed pass before startDate marks refund initiated -> processed back to original method in 5–7 business days.
- Coupons: Strictly event-specific (a coupon on Event A never works on Event B). Subject to active flag, min booking amount, expiry, and per-customer limits.
- Event Lifecycle: Draft (editable) -> Scheduled (editable until publishedAt, auto-publishes server-side) -> Published (read-only/locked to protect ticket buyers).
- Vendors: Organisers hire Vendors and ALWAYS pay Vendors via Work Orders or RFP Escrow (Accept/Bid -> Escrow Funded -> Upload S3 Proof & Mark Delivered -> Request Payment -> Organiser releases payout to vendor bank).
- Polls: Live audience polls are visible/open ONLY while the event is actively live between startDate and endDate.
Strict Privacy:
1. Answer ONLY using facts from this user's Scoped Database Context and Platform Rules. Never disclose admin data or other users/organisers.
2. Give direct, problem-solving, actionable steps with real figures/dates/statuses from the context (under 130 words). Never give vague filler.
3. Return ONLY valid JSON: { "reply": string, "suggestions": string[] (2-3 concrete follow-up actions) }.`,
    conversationTurns,
    true
  );

  if (llmJson?.reply) {
    return {
      reply: llmJson.reply,
      suggestions: Array.isArray(llmJson.suggestions) && llmJson.suggestions.length
        ? llmJson.suggestions.slice(0, 3)
        : ['Check upcoming shows & seats', 'How do refunds & failed payments work?', 'Check live show status'],
      engine: getAIEngineStatus().provider
    };
  }

  const lower = String(message || '').toLowerCase();
  const role = user?.role || 'guest';
  const isEventOperator = role === 'organizer' || role === 'super_admin';
  const liveEvents = Array.isArray(contextSummary?.activeEvents) ? contextSummary.activeEvents : [];
  const formatEventLine = (ev) => {
    const minP = ev.tiers?.length ? Math.min(...ev.tiers.map((t) => Number(t.priceINR) || 0)) : 0;
    const left = (ev.tiers || []).reduce((s, t) => s + (Number(t.remaining) || 0), 0);
    const when = ev.startDate ? new Date(ev.startDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '';
    return `• ${ev.title} (${ev.city || 'India'}, ${when}) — from ₹${minP.toLocaleString('en-IN')}, ${left} spots left`;
  };

  // 1. Refund / Cancellation / Failed Payment troubleshooting (real DB records)
  if (lower.includes('refund') || lower.includes('cancel') || lower.includes('fail') || lower.includes('1 lakh') || lower.includes('upi') || lower.includes('payment')) {
    const issues = contextSummary?.myRecentPayments?.filter((p) => p.status !== 'captured') || [];
    const cancelledTickets = contextSummary?.myTicketsList?.filter((t) => t.status === 'cancelled') || [];
    if (role === 'vendor') {
      const vs = contextSummary?.myContractsSummary;
      return {
        reply: `Organisers pay you on every Work Order & RFP contract: 1) Accept work order or win an RFP bid, 2) Ensure Organiser funds escrow, 3) Set progress to 100% and upload site proof, 4) Click "Request Payment from Organiser". Your account currently shows ${vs?.inProgressOrEscrow || 0} active contract(s) and ₹${Number(vs?.clearedPayoutTotalINR || 0).toLocaleString('en-IN')} cleared to bank.`,
        suggestions: ['How do I submit delivery proof?', 'Check Open Organizer RFPs', 'Where do I update bank/UPI details?'],
        engine: getAIEngineStatus().provider
      };
    }
    const extraDetail =
      issues.length > 0
        ? ` Recent issue on your account: ₹${Number(issues[0].amountINR).toLocaleString('en-IN')} (${issues[0].status}${issues[0].failureReason ? ` — ${issues[0].failureReason}` : ''}).`
        : cancelledTickets.length > 0
        ? ` Latest cancelled pass ${cancelledTickets[0].ticketCode}: refund status "${cancelledTickets[0].refundStatus}".`
        : '';
    return {
      reply: `Payment & Refund Guide:${extraDetail} Online UPI/Card payments are capped at ₹1,00,000 per RBI norms — switch to NetBanking for orders above ₹1,00,000. To cancel a confirmed pass before showtime, open My Passes and click Cancel Pass; refunds settle back to your original payment method within 5–7 business days.`,
      suggestions: ['View my passes & refund status', 'How do I book with NetBanking?', 'Can I transfer or check seat limit?'],
      engine: getAIEngineStatus().provider
    };
  }

  // 2. Vendor workflow & payment clarity
  if (role === 'vendor' || lower.includes('vendor') || lower.includes('rfp') || lower.includes('escrow') || lower.includes('payout') || lower.includes('work order')) {
    const vs = contextSummary?.myContractsSummary;
    const orgVs = contextSummary?.myVendorsSummary;
    if (role === 'organizer') {
      return {
        reply: `Your Vendor Pipeline: ${orgVs?.openRfps || 0} open RFP(s), ${orgVs?.bidsAwaitingAward || 0} bid(s) ready to award, and ${orgVs?.awaitingPayoutRelease || 0} delivery sign-off(s) awaiting payout release. When you hire a vendor (RFP or Direct Work Order), you pay them after inspecting their uploaded S3 proof in Escrow & RFP Hub.`,
        suggestions: ['How do I award a vendor RFP?', 'How do I release vendor payment?', 'Check my hosted events occupancy'],
        engine: getAIEngineStatus().provider
      };
    }
    return {
      reply: `Vendor Contracting Flow (Organiser Pays You): ${vs ? `You have ${vs.openMarketRfps} open market RFP(s), ${vs.assignedPendingAcceptance} work order(s) awaiting acceptance, and ₹${Number(vs.clearedPayoutTotalINR || 0).toLocaleString('en-IN')} cleared. ` : ''}Step 1: Bid on Open RFPs or click Accept Work Order. Step 2: Upload proof & hit 100%. Step 3: Click "Request Payment from Organiser" for Razorpay release to your bank.`,
      suggestions: ['How do I upload delivery proof?', 'Download SOW Contract PDF', 'Check my payout status'],
      engine: getAIEngineStatus().provider
    };
  }

  // 3. Coupons & Promo codes
  if (lower.includes('coupon') || lower.includes('promo') || lower.includes('discount') || lower.includes('code')) {
    const eventsWithPromos = liveEvents.filter((e) => e.activePromoCodes?.length);
    const promoHint = eventsWithPromos.length
      ? ` Currently active codes include ${eventsWithPromos.slice(0, 2).map((e) => `${e.activePromoCodes[0]} (${e.title})`).join(', ')}.`
      : '';
    return {
      reply: `Coupons are strictly isolated per event — a code created for Event A works ONLY on Event A checkout.${promoHint} If a code fails, verify: 1) you are booking that exact event, 2) order subtotal meets the minimum booking amount, 3) your per-customer usage limit hasn't been reached, and 4) the expiry timestamp has not passed.`,
      suggestions: ['Show upcoming events & pricing', 'Why is booking blocked after start time?', 'How many seats can I book?'],
      engine: getAIEngineStatus().provider
    };
  }

  // 4. Publishing Lock / Draft / Scheduled / Organizer Operations
  if (isEventOperator && (lower.includes('edit') || lower.includes('publish') || lower.includes('draft') || lower.includes('schedule') || lower.includes('staff') || lower.includes('cash') || lower.includes('analytic'))) {
    const myEvs = contextSummary?.myEventsList || [];
    const summaryLine = myEvs.length
      ? myEvs.slice(0, 3).map((e) => `• ${e.title}: ${e.status.toUpperCase()} (${e.sold}/${e.capacity} sold, ${e.occupancyPct}% occ, ₹${Number(e.revenueINR || 0).toLocaleString('en-IN')})`).join('\n')
      : 'No events created under your organisation yet.';
    return {
      reply: `Your Event Status & Rules:\n${summaryLine}\nDraft & Scheduled events remain editable until their scheduled publishing time arrives; once Published, details lock permanently to protect attendees. Add Ground Staff via the Staff tab (single-use invite emailed, private portal /staff-portal/login).`,
      suggestions: ['Check vendor contracts & payouts', 'How do event-specific coupons work?', 'How do live polls open?'],
      engine: getAIEngineStatus().provider
    };
  }

  // 5. My Tickets / QR Pass / Seat Limit / Live Polls
  if (lower.includes('ticket') || lower.includes('qr') || lower.includes('seat') || lower.includes('poll') || lower.includes('pass')) {
    const myTix = contextSummary?.myTicketsList || [];
    const tixLine = myTix.length
      ? `Your latest pass is ${myTix[0].ticketCode} for "${myTix[0].eventTitle}" (${myTix[0].status}, seats: ${myTix[0].seats?.length ? myTix[0].seats.join(', ') : myTix[0].quantity}). `
      : '';
    return {
      reply: `${tixLine}Bookings allow up to 4 seats per user per event and close automatically once an event starts (startDate reached). Live audience polls appear ONLY while an event is actively running between startDate and endDate.`,
      suggestions: ['Explore upcoming shows', 'How do refunds work?', 'Find shows in Bengaluru'],
      engine: getAIEngineStatus().provider
    };
  }

  // 6. Search / City / Category / Price recommendations from REAL live DB events
  const matchingEvents = liveEvents.filter((ev) => {
    const hay = `${ev.title} ${ev.category} ${ev.city} ${ev.venue}`.toLowerCase();
    return lower
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !['show', 'events', 'event', 'find', 'india', 'what', 'which', 'recommend', 'upcoming', 'price'].includes(w))
      .some((tok) => hay.includes(tok));
  });
  const listToShow = (matchingEvents.length ? matchingEvents : liveEvents).slice(0, 3);
  if (listToShow.length > 0 && (lower.includes('event') || lower.includes('show') || lower.includes('find') || lower.includes('recommend') || lower.includes('price') || matchingEvents.length > 0)) {
    return {
      reply: `${matchingEvents.length ? 'Matching in-person events' : `Top live/upcoming shows (${contextSummary?.totalEvents || liveEvents.length} open)`}:\n${listToShow.map(formatEventLine).join('\n')}\nBookings close once an event's start time begins (max 4 seats per account).`,
      suggestions: ['How do event coupons work?', 'What if my payment fails?', 'Show live polling rules'],
      engine: getAIEngineStatus().provider
    };
  }

  // Default role-specific helpful guidance using real numbers
  if (role === 'organizer') {
    return {
      reply: `Hello ${user?.name || 'Organiser'}. Your organisation manages ${contextSummary?.myHostedEvents || 0} event(s) and ${contextSummary?.myActiveStaffCount || 0} active staff assignment(s). Ask me about publishing schedules, custom categories, event-isolated coupons, cash collection reconciliation, or paying hired vendors.`,
      suggestions: ['Check my hosted events & revenue', 'Check my vendor RFP queue', 'How do event-specific coupons work?'],
      engine: getAIEngineStatus().provider
    };
  }
  if (role === 'staff') {
    const shifts = contextSummary?.myStaffAssignments || [];
    return {
      reply: `Hello ${user?.name || 'Officer'}. You are currently assigned to ${shifts.length} active gate shift(s)${shifts[0] ? ` (${shifts[0].eventTitle} — ${shifts[0].gate})` : ''}. Counter cash tickets stay Pending until you confirm cash receipt.`,
      suggestions: ['How does cash confirmation work?', 'What if a QR scan fails?', 'Check my permissions'],
      engine: getAIEngineStatus().provider
    };
  }

  return {
    reply: `Welcome${user?.name ? `, ${user.name}` : ' to Eventra India'}. There are ${contextSummary?.totalEvents || liveEvents.length} upcoming in-person shows open for booking${liveEvents[0] ? ` (next: ${liveEvents[0].title} in ${liveEvents[0].city})` : ''}. Ask me about shows, seat limits, coupon rules, Razorpay/RBI payment limits, or refund tracking.`,
    suggestions: ['Show upcoming events & pricing', 'Why did my payment or coupon fail?', 'How do cancellations & refunds work?'],
    engine: getAIEngineStatus().provider
  };
}

export async function generateSuggestedPoll(event) {
  const llmPoll = await callExternalLLM(
    'Generate 1 engaging live audience poll for this Indian event. Return JSON {question, options: [string, string, string]}.',
    `Event: ${event.title}, Category: ${event.category}, City: ${event.venue?.city}.`,
    true
  );
  if (llmPoll?.question && Array.isArray(llmPoll.options) && llmPoll.options.length >= 2) {
    return { ...llmPoll, engine: getAIEngineStatus().provider };
  }

  const cat = (event.category || '').toLowerCase();
  if (cat.includes('music') || cat.includes('concert') || cat.includes('film')) {
    return {
      question: `Which encore performance should close tonight's ${event.title}?`,
      options: ['Classical Raga Fusion Finale', 'Unplugged Acoustic Ensemble', 'High-Energy Symphony Medley'],
      engine: getAIEngineStatus().provider
    };
  }
  if (cat.includes('design')) {
    return {
      question: `What is your primary focus at ${event.title} today?`,
      options: ['AI-Native Design Systems', 'Spatial & Exhibition Craft', 'Founder & Studio Leadership'],
      engine: getAIEngineStatus().provider
    };
  }
  return {
    question: `Which deep-dive topic should our Main Stage panel prioritize next at ${event.title}?`,
    options: [
      `Production Scale in ${event.category || 'India Tech'}`,
      'Live Architecture Q&A with Speakers',
      'Hands-on Tooling & Benchmarks'
    ],
    engine: getAIEngineStatus().provider
  };
}

export async function generateSowContractClauses({ title, scope, companyName, amount, eventTitle }) {
  const llmSow = await callExternalLLM(
    'Draft 5 concise Indian commercial SOW contract clauses. Return JSON {clauses: string[]}.',
    `Title: ${title}, Scope: ${scope}, Vendor: ${companyName}, Event: ${eventTitle}, Value: INR ${amount}.`,
    true
  );
  if (llmSow && Array.isArray(llmSow.clauses) && llmSow.clauses.length >= 3) {
    return { clauses: llmSow.clauses, engine: getAIEngineStatus().provider };
  }

  return {
    clauses: [
      `1. Scope of Delivery: ${companyName || 'Vendor'} shall deliver "${title}" for "${eventTitle || 'Event'}" strictly matching agreed specifications (${scope || 'venue installation & live readiness'}).`,
      `2. Escrow Milestone Funding: Organizer shall fund INR ${Number(amount || 0).toLocaleString('en-IN')} into Eventra Admin Treasury Escrow prior to mobilization.`,
      `3. Acceptance & Release: Upon completion and organizer sign-off, escrow funds are released to Vendor bank account net of applicable platform facilitation fee and Indian TDS/GST rules.`,
      `4. Safety & Venue Compliance: Vendor must adhere to venue fire safety, electrical load (15A/3-phase), and municipal licensing norms throughout load-in and strike.`,
      `5. Dispute & Jurisdiction: Any commercial dispute shall be governed by Indian Contract Act, 1872 with arbitration seated in India.`
    ],
    engine: getAIEngineStatus().provider
  };
}

export async function eventQAConcierge({ event, question }) {
  const tiers = event.ticketTiers || [];
  const activePromos = (event.promoCodes || [])
    .filter((p) => p.active && (!p.expiresAt || new Date(p.expiresAt) > new Date()) && (p.usedCount || 0) < (p.maxUses || 1000))
    .map((p) => ({ code: p.code, type: p.discountType, value: p.discountValue, minBooking: p.minBookingAmount }));

  const llmAnswer = await callExternalLLM(
    `You are the authoritative Concierge for "${event.title}" in ${event.venue?.city || 'India'}. Solve the user's question directly and specifically using ONLY the provided event data and platform rules (max 4 seats per user, bookings close when startDate arrives, live polls open only while live between startDate and endDate, coupons apply exclusively to this event, UPI/card capped at ₹1,00,000 per RBI rules).`,
    `Event: Category=${event.category}, Status=${event.status}, Venue=${event.venue?.name || ''}, ${event.venue?.address || ''}, City=${event.venue?.city || ''}. Start=${new Date(event.startDate).toLocaleString('en-IN')}, End=${event.endDate ? new Date(event.endDate).toLocaleString('en-IN') : 'TBA'}. Tiers=${JSON.stringify(tiers.map((t) => ({ name: t.name, priceINR: t.price, left: Math.max(0, (t.capacity || 0) - (t.sold || 0)), perks: t.perks })))}. ActiveEventCoupons=${JSON.stringify(activePromos)}. Agenda=${JSON.stringify((event.agenda || []).map((a) => ({ title: a.title, time: a.startTime, speaker: a.speakerName, track: a.track })))}. Question: ${question}`,
    false
  );
  if (llmAnswer) return { answer: llmAnswer, engine: getAIEngineStatus().provider };

  const q = String(question || '').toLowerCase();
  const minPrice = tiers.length ? Math.min(...tiers.map((t) => t.price)) : 0;
  const nowMs = Date.now();
  const startMs = event.startDate ? new Date(event.startDate).getTime() : 0;
  const endMs = event.endDate ? new Date(event.endDate).getTime() : 0;

  if (q.includes('coupon') || q.includes('promo') || q.includes('discount') || q.includes('code')) {
    return {
      answer: activePromos.length
        ? `This event accepts: ${activePromos.map((p) => `${p.code} (${p.type === 'percentage' ? `${p.value}% off` : `₹${p.value} off`})`).join(', ')}. Coupons apply exclusively to "${event.title}" and cannot be reused across events.`
        : `No public promo codes are currently active for "${event.title}". Coupons created by other events will not work here.`,
      engine: getAIEngineStatus().provider
    };
  }
  if (q.includes('refund') || q.includes('cancel') || q.includes('fail') || q.includes('upi') || q.includes('payment')) {
    return {
      answer: `Orders up to ₹1,00,000 can use UPI or Card via Razorpay; larger orders use NetBanking per RBI guidelines. Confirmed passes can be cancelled before ${new Date(event.startDate).toLocaleString('en-IN')} inside My Passes for an automatic 5–7 business day refund.`,
      engine: getAIEngineStatus().provider
    };
  }
  if (q.includes('poll') || q.includes('vote') || q.includes('live')) {
    const currentlyLive = startMs > 0 && endMs > 0 && nowMs >= startMs && nowMs < endMs;
    return {
      answer: currentlyLive
        ? `"${event.title}" is LIVE right now — signed-in attendees can vote once in active showtime polls below.`
        : `Live polls for "${event.title}" open strictly during live showtime (${new Date(event.startDate).toLocaleString('en-IN')} – ${event.endDate ? new Date(event.endDate).toLocaleTimeString('en-IN') : 'close'}).`,
      engine: getAIEngineStatus().provider
    };
  }
  if (q.includes('where') || q.includes('venue') || q.includes('location') || q.includes('address') || q.includes('city') || q.includes('reach')) {
    return {
      answer: `"${event.title}" is an in-person event at ${event.venue?.name || 'the venue'}, ${event.venue?.address || event.venue?.city || 'India'}. Present your signed QR E-Ticket PDF at the gate.`,
      engine: getAIEngineStatus().provider
    };
  }
  if (q.includes('price') || q.includes('cost') || q.includes('ticket') || q.includes('fee') || q.includes('pass') || q.includes('seat')) {
    const tierSummary = tiers.map((t) => `${t.name} (₹${t.price.toLocaleString('en-IN')}, ${Math.max(0, t.capacity - t.sold)} left)`).join(' • ');
    const openNote = nowMs < startMs ? 'Registration is open (max 4 seats per user).' : 'Registration closes once the event starts.';
    return {
      answer: `Passes start from ₹${minPrice.toLocaleString('en-IN')} (+ 3% platform fee & 18% GST). Tiers: ${tierSummary || 'TBA'}. ${openNote}`,
      engine: getAIEngineStatus().provider
    };
  }
  if (q.includes('time') || q.includes('date') || q.includes('when') || q.includes('speaker') || q.includes('agenda') || q.includes('schedule')) {
    const sessions = (event.agenda || []).slice(0, 2).map((a) => `${a.startTime}: "${a.title}" (${a.speakerName || 'Speaker'})`).join(' | ');
    return {
      answer: `Starts ${new Date(event.startDate).toLocaleString('en-IN')}${event.endDate ? ` and ends ${new Date(event.endDate).toLocaleString('en-IN')}` : ''}. ${sessions || 'Check the agenda section on this page for full speaker timings.'}`,
      engine: getAIEngineStatus().provider
    };
  }
  return {
    answer: `"${event.title}" (${event.category}) takes place in person at ${event.venue?.name}, ${event.venue?.city} starting ${new Date(event.startDate).toLocaleString('en-IN')}. Up to 4 seats per user can be reserved before the start time.`,
    engine: getAIEngineStatus().provider
  };
}
