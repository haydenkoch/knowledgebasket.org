/**
 * Search-quality corpus: about 300 invented listings across the five coils, plus
 * the cases tests/search-ranking.test.ts scores. Every slug starts with `sr-` so
 * the harness can find and delete its own rows. Organisations, businesses and
 * people are made up; tribe, nation and place names are real.
 *
 * Expectations describe what a person would want, not what search does today.
 * All dates are relative to import time so the corpus never expires.
 */
import type {
	events,
	funding,
	jobs,
	redPagesBusinesses,
	toolboxResources
} from '$lib/server/db/schema';

export type EventRow = typeof events.$inferInsert;
export type FundingRow = typeof funding.$inferInsert;
export type JobRow = typeof jobs.$inferInsert;
export type BusinessRow = typeof redPagesBusinesses.$inferInsert;
export type ResourceRow = typeof toolboxResources.$inferInsert;

const NOW = Date.now();
const DAY = 86_400_000;
const HOUR = 3_600_000;

/** A moment `days` from now at the given UTC hour (18:00 UTC is mid-morning Pacific). */
export function daysFromNow(days: number, utcHour = 18): Date {
	const date = new Date(NOW + days * DAY);
	date.setUTCHours(utcHour, 0, 0, 0);
	return date;
}
const ago = (days: number) => new Date(NOW - days * DAY);
const slug = (section: string, n: number) => `sr-${section}-${String(n).padStart(3, '0')}`;
const pick = <T>(list: readonly T[], i: number) => list[i % list.length];

// ---------------------------------------------------------------- events

function event(n: number, title: string, description: string, extra: Partial<EventRow> = {}) {
	const startDate = daysFromNow(9 + (n % 45));
	const row: EventRow = {
		slug: slug('ev', n),
		title,
		description,
		status: 'published',
		region: 'California',
		type: 'Other',
		types: ['Other'],
		cost: 'Free',
		eventFormat: 'in_person',
		startDate,
		endDate: new Date(startDate.getTime() + 3 * HOUR),
		updatedAt: ago(8 + ((n * 7) % 30)),
		...extra
	};
	return row;
}
const powwow = { type: 'Powwow', types: ['Powwow'] };
const bigTime = { type: 'Big Time', types: ['Big Time'] };

const handEvents: EventRow[] = [
	event(
		1,
		'Basket Weaving Workshop',
		'Learn to gather and prepare sedge root and willow for a twined Washoe-style basket. Materials provided; all skill levels welcome.',
		{
			hostOrg: 'High Sierra Weavers Circle',
			location: 'Tahoe City, CA',
			region: 'Sierra Nevada',
			tags: ['basketry', 'traditional arts'],
			updatedAt: ago(40)
		}
	),
	event(
		2,
		'Basket Weaving Workshop for Youth',
		'A hands-on basketry afternoon for ages 10 to 17, led by Miwok weavers.',
		{ hostOrg: 'Foothill Youth Arts Collective', location: 'Sonora, CA', updatedAt: ago(2) }
	),
	event(
		3,
		'Introduction to Basket Weaving',
		'A four-week online series covering materials, gathering ethics and starter coiling techniques.',
		{
			hostOrg: 'Foothill Youth Arts Collective',
			region: 'National',
			eventFormat: 'online',
			updatedAt: ago(1)
		}
	),
	event(
		4,
		'Cultural Burning Workshop',
		'Field day with Maidu fire practitioners on burn planning, safety and tending black oak stands.',
		{
			hostOrg: 'Plumas Fire Circle',
			location: 'Quincy, CA',
			region: 'Sierra Nevada',
			updatedAt: ago(30)
		}
	),
	// Last month's all-day session ended three days ago.
	event(
		5,
		'Cultural Burning Workshop',
		'Field day with Maidu fire practitioners on burn planning, safety and tending black oak stands.',
		{
			hostOrg: 'Plumas Fire Circle',
			location: 'Quincy, CA',
			isAllDay: true,
			startDate: daysFromNow(-4, 0),
			endDate: daysFromNow(-3, 0),
			updatedAt: ago(1)
		}
	),
	event(6, 'Cultural Burning Workshop', 'Draft copy of the fall cultural burning field day.', {
		status: 'draft',
		updatedAt: ago(0.5)
	}),
	event(
		7,
		'Spring Powwow at Pyramid Lake',
		'Grand entry at noon with host drums, dance specials, regalia contests and food vendors.',
		{
			...powwow,
			hostOrg: 'Numu Gathering Committee',
			location: 'Nixon, NV',
			region: 'Sierra Nevada',
			tags: ['dance', 'drum'],
			updatedAt: ago(25)
		}
	),
	event(
		8,
		'Bishop Pow-Wow and Hand Game Tournament',
		'Two days of dancing and hand game teams from across the Owens Valley. Regalia encouraged.',
		{
			...powwow,
			hostOrg: 'Owens Valley Gathering Committee',
			location: 'Bishop, CA',
			updatedAt: ago(18)
		}
	),
	event(
		9,
		'Hilo Pow Wow Gathering',
		'An intertribal gathering of mainland and island dancers with hula and drum groups.',
		{
			...powwow,
			hostOrg: 'Island Intertribal Circle',
			location: 'Hilo, HI',
			region: 'National',
			updatedAt: ago(22)
		}
	),
	event(
		10,
		'Salmon Run Celebration',
		'Celebrate the return of fall chinook with songs, a riverside meal and a youth fishing derby.',
		{ hostOrg: 'Lower Klamath River Keepers', location: 'Klamath, CA', updatedAt: ago(50) }
	),
	event(
		11,
		'River Ecology Field Day',
		'Students help monitor juvenile salmon habitat and water temperature with tribal biologists.',
		{ location: 'Weitchpec, CA', updatedAt: ago(3) }
	),
	event(
		12,
		'Fish Camp Cooking Night',
		'Traditional smoked salmon and eel preparation with Yurok and Hupa cooks.',
		{ location: 'Hoopa, CA', updatedAt: ago(4) }
	),
	event(
		13,
		'Klamath Dam Removal Anniversary Gathering',
		'A community meal marking salmon returning upstream past the old dam sites.',
		{ ...bigTime, location: 'Yreka, CA', updatedAt: ago(5) }
	),
	event(
		14,
		'Watershed Youth Summit',
		'Youth teams present salmon restoration and creek cleanup projects.',
		{ type: 'Summit', types: ['Summit'], location: 'Eureka, CA', updatedAt: ago(6) }
	),
	event(
		15,
		'Round Valley Big Time Arts Market',
		'Pomo and Yuki artists sell baskets, beadwork and prints during the Big Time weekend.',
		{ ...bigTime, hostOrg: 'Round Valley Arts Guild', location: 'Covelo, CA', updatedAt: ago(35) }
	),
	// Timed event that ended two days ago.
	event(16, 'Round Valley Big Time', 'Dances, games and a community meal in Covelo.', {
		...bigTime,
		location: 'Covelo, CA',
		startDate: new Date(NOW - 2 * DAY - 4 * HOUR),
		endDate: new Date(NOW - 2 * DAY),
		updatedAt: ago(1)
	}),
	event(17, 'Round Valley Big Time', 'Cancelled this year because of wildfire smoke.', {
		...bigTime,
		location: 'Covelo, CA',
		status: 'cancelled',
		cancelledAt: ago(1),
		updatedAt: ago(1)
	}),
	event(
		18,
		'Grant Writing Basics for Tribal Nonprofits',
		'A half-day session on finding funders, budgets and need statements.',
		{ hostOrg: 'Sierra Native Capacity Lab', location: 'Sacramento, CA', updatedAt: ago(3) }
	),
	event(
		19,
		'Missing and Murdered Indigenous Women Awareness Walk',
		'Walk from the Capitol to honor relatives; red dress installation and family speakers.',
		{ hostOrg: 'Red Ribbon Families Network', location: 'Sacramento, CA', updatedAt: ago(14) }
	),
	event(20, 'MMIW Community Vigil', 'Candlelight vigil and resource tables for families.', {
		hostOrg: 'Red Ribbon Families Network',
		location: 'Fresno, CA',
		updatedAt: ago(9)
	}),
	event(21, 'Diné Weavers Market', 'Navajo rugs, sashes and weaving tools from family weavers.', {
		type: 'Marketplace',
		types: ['Marketplace'],
		location: 'Window Rock, AZ',
		region: 'National'
	}),
	event(
		22,
		'Children’s Story Hour in Paiute',
		'Picture books and songs in Paiute for kids under eight and their families.',
		{ hostOrg: 'Owens Valley Language Program', location: 'Bishop, CA', updatedAt: ago(20) }
	),
	event(
		23,
		'Elders Luncheon and Health Fair',
		'Blood pressure checks, Medicare help and a traditional foods lunch.',
		{ hostOrg: 'Owens Valley Elders Council', location: 'Bishop, CA', updatedAt: ago(11) }
	),
	event(
		24,
		'Acorn Processing Demonstration',
		'Watch acorns cracked, winnowed, ground and leached the Miwok way, then taste fresh acorn mush.',
		{
			hostOrg: 'Ahwahnee Acorn Keepers',
			location: 'Yosemite Valley, CA',
			region: 'Sierra Nevada',
			updatedAt: ago(20)
		}
	),
	event(
		25,
		'Makahiki Hula Gathering',
		'Hula hālau share chant and dance to open the Makahiki season.',
		{
			...{ type: 'Festival', types: ['Festival', 'Celebration'] },
			location: 'Kāneʻohe, Oʻahu, HI',
			region: 'National'
		}
	),
	event(
		26,
		'Columbia River Gorge Gathering',
		'Salmon bake, canoe landing and treaty fishing rights talks along the river.',
		{ location: 'The Dalles, OR', region: 'National', updatedAt: ago(2) }
	),
	event(
		27,
		'Arkansas Valley Native Arts Fair',
		'Juried art fair with painting, pottery and beadwork.',
		{
			type: 'Art Exhibit',
			types: ['Art Exhibit'],
			location: 'Cañon City, CO',
			region: 'National'
		}
	),
	event(
		28,
		'Evening Language Table',
		'Practice everyday phrases over dinner with fluent speakers.',
		{
			hostOrg: 'Karuk Language Circle',
			location: 'Happy Camp, CA'
		}
	),
	event(
		30,
		'Cultural Fire Training Exchange',
		'A week of prescribed burning on tribal and national forest lands for crews and students.',
		{
			hostOrg: 'Plumas Fire Circle',
			location: 'Greenville, CA',
			region: 'Sierra Nevada',
			updatedAt: ago(2)
		}
	),
	event(
		31,
		'Washoe Language Immersion Weekend',
		'Two days of Washoe-only songs, games and cooking for learners at every level.',
		{
			hostOrg: 'Great Basin Language Alliance',
			location: 'Gardnerville, NV',
			region: 'Sierra Nevada',
			updatedAt: ago(28)
		}
	),
	event(33, 'Washoe Language Immersion Weekend', 'Private session for program staff.', {
		location: 'Gardnerville, NV',
		unlisted: true,
		updatedAt: ago(1)
	}),
	event(34, 'Washoe Language Immersion Weekend', 'Submitted for review.', {
		location: 'Gardnerville, NV',
		status: 'pending',
		updatedAt: ago(1)
	}),
	event(
		35,
		'Northern Pueblos Artist Market',
		'Pottery, micaceous clay and silverwork from Pueblo artists.',
		{ type: 'Marketplace', types: ['Marketplace'], location: 'Española, NM', region: 'National' }
	)
];

const EVENT_TOPICS: [string, string, string[]][] = [
	[
		'Beadwork Circle',
		'Bring a project or start a new one; loom and two-needle techniques shared by local artists.',
		['Other']
	],
	[
		'Elders Storytelling Night',
		'Elders share winter stories and family histories; light dinner served.',
		['Community Meeting']
	],
	[
		'Native Film Night',
		'Short films by Indigenous filmmakers followed by a director Q&A.',
		['Film Screening']
	],
	[
		'Tribal Youth Leadership Retreat',
		'Weekend retreat for high school students on leadership, wellness and tribal government.',
		['Conference']
	],
	[
		'Community Garden Workday',
		'Help plant and mulch native food beds; tools and lunch provided.',
		['Community Meeting']
	],
	[
		'Tribal Sovereignty Forum',
		'Panel on jurisdiction, self-governance and intergovernmental agreements.',
		['Forum']
	],
	[
		'Native Business Summit',
		'Workshops on procurement, financing and marketing for Native entrepreneurs.',
		['Summit']
	],
	[
		'Indigenous Art Exhibit Opening',
		'Opening reception for a group show of contemporary Native painting and sculpture.',
		['Art Exhibit']
	],
	[
		'Drum Making Class',
		'Build a hand drum from a cedar frame and rawhide over two evenings.',
		['Other']
	],
	[
		'Pine Nut Harvest Gathering',
		'Family camp for the fall pine nut harvest with roasting demonstrations and songs.',
		['Celebration']
	],
	[
		'Native Health and Wellness Fair',
		'Free screenings, diabetes prevention resources and cooking demos.',
		['Community Meeting']
	],
	[
		'Tribal Water Rights Symposium',
		'Experts discuss groundwater, adjudication and tribal water settlements.',
		['Symposium']
	],
	[
		'Native Makers Marketplace',
		'Jewelry, prints, beadwork and foods from Native artists and small businesses.',
		['Marketplace']
	],
	[
		'Social Songs and Round Dance',
		'An evening of social songs and round dances; everyone welcome to join.',
		['Performance']
	],
	[
		'Native Plant Walk',
		'Guided walk identifying food, medicine and fiber plants along the creek.',
		['Other']
	],
	[
		'Tribal Emergency Preparedness Training',
		'Wildfire evacuation planning and community alert systems for tribal households.',
		['Community Meeting']
	],
	[
		'Native Voices Poetry Reading',
		'Indigenous poets read new work; open mic follows.',
		['Performance']
	],
	[
		'Indigenous Peoples Day Celebration',
		'Music, speakers, food vendors and a kids’ area.',
		['Festival', 'Celebration']
	]
];
const EVENT_PLACES: [string, string][] = [
	['Sacramento, CA', 'California'],
	['Reno, NV', 'Sierra Nevada'],
	['Fresno, CA', 'California'],
	['Eureka, CA', 'California'],
	['Grass Valley, CA', 'Sierra Nevada'],
	['Santa Rosa, CA', 'California'],
	['Ukiah, CA', 'California'],
	['San Diego, CA', 'California'],
	['Truckee, CA', 'Sierra Nevada'],
	['Albuquerque, NM', 'National'],
	['Riverside, CA', 'California']
];
const EVENT_HOSTS = [
	'Sierra Native Alliance Network',
	'Valley Indigenous Arts Council',
	'Redwood Coast Native Community Center',
	'Great Basin Cultural Collective',
	'Southern California Native Gathering Society',
	'Four Rivers Intertribal Council'
];
const COSTS = ['Free', 'Free, registration required', 'Sliding scale', 'Paid'];

const fillerEvents = Array.from({ length: 27 }, (_, i) => {
	const [topic, description, types] = pick(EVENT_TOPICS, i);
	const [location, region] = pick(EVENT_PLACES, i * 5);
	return event(101 + i, `${topic} in ${location.split(',')[0]}`, description, {
		types,
		type: types[0],
		location,
		region,
		hostOrg: pick(EVENT_HOSTS, i),
		cost: pick(COSTS, i),
		updatedAt: ago(1 + ((i * 13) % 70))
	});
});

export const corpusEvents: EventRow[] = [...handEvents, ...fillerEvents];

// ---------------------------------------------------------------- funding

function grant(n: number, title: string, description: string, extra: Partial<FundingRow> = {}) {
	const row: FundingRow = {
		slug: slug('fu', n),
		title,
		description,
		status: 'published',
		applicationStatus: 'open',
		fundingType: 'Private Foundation',
		region: 'California',
		deadline: daysFromNow(20 + (n % 90)),
		updatedAt: ago(8 + ((n * 5) % 30)),
		...extra
	};
	return row;
}

const climate =
	'Planning and implementation awards for tribes adapting to heat, drought, flooding and sea level rise.';
const handFunding: FundingRow[] = [
	// Rolling program: one round's deadline is past but applications stay open.
	grant(1, 'Tribal Climate Resilience Grant', climate, {
		funderName: 'Cascadia Climate Trust',
		applicationStatus: 'rolling',
		deadline: daysFromNow(-20),
		focusAreas: ['Environment'],
		updatedAt: ago(45)
	}),
	grant(2, 'Tribal Climate Resilience Grant', climate, {
		funderName: 'Cascadia Climate Trust',
		deadline: daysFromNow(-5),
		updatedAt: ago(1)
	}),
	grant(3, 'Tribal Climate Resilience Grant', climate, {
		funderName: 'Cascadia Climate Trust',
		applicationStatus: 'closed',
		deadline: daysFromNow(30),
		updatedAt: ago(1)
	}),
	grant(4, 'Tribal Climate Resilience Grant', climate, { status: 'rejected', updatedAt: ago(1) }),
	grant(
		5,
		'Native Nursing Scholarship',
		'Tuition support for Native students in nursing and allied health programs.',
		{
			funderName: 'Golden Oak Community Foundation',
			focusAreas: ['Health', 'Education'],
			updatedAt: ago(30)
		}
	),
	grant(
		6,
		'Graduate Scholarship for Tribal Health Leaders',
		'Covers graduate study in public health, health administration or medicine.',
		{
			funderName: 'Golden Oak Community Foundation',
			focusAreas: ['Health', 'Education'],
			updatedAt: ago(26)
		}
	),
	grant(
		7,
		'Tribal Housing Rehabilitation Grant',
		'Repairs, weatherization and accessibility upgrades for tribally owned homes.',
		{
			funderName: 'Department of Housing and Urban Development',
			fundingType: 'Federal',
			focusAreas: ['Housing'],
			region: 'National',
			updatedAt: ago(60)
		}
	),
	grant(
		8,
		'HUD Tribal Home Repair Round',
		'Second round of home repair awards for tribal housing departments.',
		{ fundingType: 'Federal', focusAreas: ['Housing'], region: 'National', updatedAt: ago(4) }
	),
	grant(
		9,
		'Request for Proposals: Watershed Restoration Planning',
		'Tribes and Native-led groups may apply for planning awards for meadow and creek restoration.',
		{
			funderName: 'Sierra Headwaters Fund',
			region: 'Sierra Nevada',
			focusAreas: ['Land Stewardship']
		}
	),
	grant(
		10,
		'RFP: Tribal Broadband Planning Grants',
		'Awards for mapping coverage gaps and designing tribal networks.',
		{
			funderName: 'Golden State Connectivity Fund',
			fundingType: 'State'
		}
	),
	grant(
		11,
		'Elders’ Nutrition Program Grant',
		'Supports congregate meals, home-delivered meals and traditional foods for elders.',
		{ funderName: 'Three Rivers Community Trust', focusAreas: ['Health'], updatedAt: ago(33) }
	),
	grant(
		12,
		'Matching Grants for Cultural Centers',
		'Capital awards for tribal cultural centers; 50% match required from tribal or partner funds.',
		{ funderName: 'Blue Oak Philanthropy', focusAreas: ['Cultural Preservation'] }
	),
	grant(
		13,
		'Native Plant Nursery Seed Kits',
		'Awards up to 500 seedling kits plus matching training for tribal nurseries.',
		{ funderName: 'Blue Oak Philanthropy', focusAreas: ['Land Stewardship'] }
	),
	grant(
		14,
		'Tribal Road Safety Planning Grant',
		'Funds safety plans, crosswalks and lighting on reservation roads.',
		{ funderName: 'Bureau of Indian Affairs', fundingType: 'Federal', region: 'National' }
	),
	grant(
		15,
		'Family Self-Sufficiency Supplement',
		'Temporary Assistance for Needy Families funds for tribal job readiness and childcare programs.',
		{ fundingType: 'Federal', focusAreas: ['Workforce Development'], region: 'National' }
	),
	grant(16, 'Native Arts Fellowship', 'Unrestricted awards for mid-career Native artists.', {
		funderName: 'Morning Star Arts Fund',
		focusAreas: ['Cultural Preservation']
	}),
	grant(
		17,
		'Language Revitalization Grant',
		'Supports Washoe, Paiute and Miwok language programs, master-apprentice teams and recordings.',
		{
			funderName: 'Great Basin Language Alliance',
			focusAreas: ['Cultural Preservation', 'Education'],
			updatedAt: ago(2)
		}
	),
	grant(
		18,
		'Cultural Preservation Grant',
		'Ongoing support for archives, oral histories and cultural sites.',
		{
			applicationStatus: 'rolling',
			deadline: null,
			focusAreas: ['Cultural Preservation']
		}
	),
	grant(
		19,
		'Fisheries Restoration Grant',
		'Habitat projects led by Yurok, Karuk and Hupa programs on the Klamath and Trinity rivers.',
		{ region: 'Northern California', focusAreas: ['Environment'] }
	),
	grant(20, 'Native Arts Fellowship', 'Closed round kept for the record.', {
		status: 'closed',
		funderName: 'Morning Star Arts Fund',
		updatedAt: ago(1)
	})
];

const FUNDING_TOPICS: [string, string, string[], string][] = [
	[
		'Youth Leadership Mini-Grant',
		'Small awards for youth-led projects, from culture camps to podcasts.',
		['Education'],
		'Private Foundation'
	],
	[
		'Community Garden Grant',
		'Supports Native-led community gardens, seed libraries and traditional food plots.',
		['Environment'],
		'NGO'
	],
	[
		'Native Small Business Microloan',
		'Low-interest loans up to $25,000 for Native-owned startups.',
		['Economic Development'],
		'Corporate'
	],
	[
		'Cultural Center Capital Grant',
		'Construction and renovation of tribal museums and cultural centers.',
		['Cultural Preservation'],
		'State'
	],
	[
		'Native Arts Project Grant',
		'Project funding for Native artists working in traditional or contemporary forms.',
		['Cultural Preservation'],
		'Private Foundation'
	],
	[
		'Tribal Emergency Preparedness Grant',
		'Helps tribes plan for wildfire, flood and power shutoff emergencies.',
		['Health'],
		'Federal'
	],
	[
		'Clean Energy Planning Grant',
		'Feasibility studies for tribal solar, microgrids and energy efficiency.',
		['Environment'],
		'Federal'
	],
	[
		'Elder Care Capacity Grant',
		'In-home care, respite and caregiver training for tribal elders.',
		['Health'],
		'State'
	],
	[
		'Water Infrastructure Planning Grant',
		'Planning and design for tribal drinking water and wastewater systems.',
		['Environment'],
		'Federal'
	],
	[
		'Workforce Training Fund',
		'Tuition, tools and stipends for apprenticeships and job training.',
		['Workforce Development'],
		'State'
	],
	[
		'Land Return Planning Grant',
		'Helps tribes and Native land trusts prepare to steward returned lands.',
		['Land Stewardship'],
		'Private Foundation'
	],
	[
		'Traditional Foods Program Grant',
		'Funds gathering, processing and education programs for traditional foods.',
		['Health', 'Cultural Preservation'],
		'NGO'
	],
	[
		'Tribal College Capacity Grant',
		'Strengthens academic programs and student services at tribal colleges.',
		['Education'],
		'Federal'
	],
	[
		'Wildfire Resilience Grant',
		'Fuel reduction, defensible space and cultural fire programs on tribal lands.',
		['Land Stewardship'],
		'State'
	],
	[
		'Native Media Fund',
		'Stipends and mentorship for Native journalists and filmmakers.',
		['Other'],
		'Private Foundation'
	]
];
const FUNDERS = [
	'Three Rivers Community Trust',
	'Pacific Crest Giving Circle',
	'High Desert Futures Fund',
	'Blue Oak Philanthropy',
	'Coastal Range Foundation'
];
const FUNDING_PREFIXES = ['', 'Sierra Nevada ', 'Northern California '];
const FUNDING_REGIONS = [
	'California',
	'Sierra Nevada',
	'Northern California',
	'National',
	'No Restriction'
];

const fillerFunding = Array.from({ length: 40 }, (_, i) => {
	const [topic, description, focusAreas, fundingType] = pick(FUNDING_TOPICS, i);
	return grant(101 + i, FUNDING_PREFIXES[Math.floor(i / 15)] + topic, description, {
		focusAreas,
		fundingType,
		funderName: pick(FUNDERS, i),
		region: pick(FUNDING_REGIONS, i),
		applicationStatus: i % 7 === 3 ? 'rolling' : 'open',
		deadline: daysFromNow(15 + ((i * 17) % 150)),
		amountDescription: `Up to $${(5 + (i % 6) * 15) * 1000}`,
		updatedAt: ago(1 + ((i * 11) % 80))
	});
});

export const corpusFunding: FundingRow[] = [...handFunding, ...fillerFunding];

// ---------------------------------------------------------------- jobs

function job(n: number, title: string, description: string, extra: Partial<JobRow> = {}) {
	const row: JobRow = {
		slug: slug('jo', n),
		title,
		description,
		status: 'published',
		jobType: 'full-time',
		sector: 'government',
		seniority: 'mid',
		workArrangement: 'in-office',
		region: 'California',
		applicationDeadline: daysFromNow(14 + (n % 60)),
		updatedAt: ago(8 + ((n * 3) % 30)),
		...extra
	};
	return row;
}

const housing = 'Sierra Foothills Tribal Housing Authority';
const nrt =
	'Monitors air, water and plant communities and helps run the tribal environmental program.';
const handJobs: JobRow[] = [
	job(
		1,
		'Tribal Housing Coordinator',
		'Manages housing applications, inspections and tenant services.',
		{
			employerName: housing,
			location: 'Auburn, CA',
			region: 'Sierra Nevada',
			updatedAt: ago(35)
		}
	),
	job(2, 'Senior Tribal Housing Coordinator', 'Leads the housing team and HUD-funded programs.', {
		employerName: housing,
		location: 'Auburn, CA',
		seniority: 'senior',
		updatedAt: ago(2)
	}),
	job(
		3,
		'Housing Coordinator, Tribal Programs',
		'Coordinates rental assistance and homebuyer classes.',
		{
			employerName: 'Coyote Valley Community Fund',
			location: 'Ukiah, CA',
			updatedAt: ago(1)
		}
	),
	// No deadline and recently posted: stays open.
	job(4, 'Natural Resources Technician', nrt, {
		employerName: 'Mono Basin Tribal Environmental Office',
		location: 'Lee Vining, CA',
		sector: 'environmental',
		applicationDeadline: null,
		updatedAt: ago(25)
	}),
	job(5, 'Natural Resources Technician', nrt, {
		employerName: 'Mono Basin Tribal Environmental Office',
		sector: 'environmental',
		applicationDeadline: daysFromNow(-3),
		updatedAt: ago(1)
	}),
	job(6, 'Natural Resources Technician', nrt, {
		sector: 'environmental',
		unlisted: true,
		updatedAt: ago(1)
	}),
	// No deadline, not open until filled, and quiet for 90 days: past the no-deadline expiry window.
	job(7, 'Natural Resources Technician', nrt, {
		sector: 'environmental',
		applicationDeadline: null,
		createdAt: ago(90),
		publishedAt: ago(90),
		updatedAt: ago(1)
	}),
	job(8, 'Natural Resources Technician', nrt, {
		sector: 'environmental',
		status: 'closed',
		closedAt: ago(2),
		updatedAt: ago(1)
	}),
	job(
		9,
		'Community Health Representative',
		'Home visits, health education and transport to appointments.',
		{
			employerName: 'Feather River Tribal Health',
			location: 'Oroville, CA',
			sector: 'health'
		}
	),
	job(
		10,
		'Behavioral Health Clinician',
		'Provides counseling for youth and families in a tribal clinic.',
		{
			employerName: 'Feather River Tribal Health',
			location: 'Chico, CA',
			sector: 'health'
		}
	),
	job(11, 'Fisheries Technician', 'Seasonal salmon counts, smolt trapping and habitat surveys.', {
		employerName: 'Klamath Basin Salmon Restoration Council',
		location: 'Arcata, CA',
		city: 'Arcata',
		state: 'CA',
		region: 'Northern California',
		sector: 'environmental',
		jobType: 'temporary',
		updatedAt: ago(30)
	}),
	job(
		12,
		'Watershed Field Crew Lead',
		'Leads a crew planting willows and removing barriers to fish passage.',
		{
			employerName: 'Redwood Coast Watershed Alliance',
			location: 'Arcata, CA',
			region: 'Northern California',
			sector: 'environmental'
		}
	),
	job(
		13,
		'IHS Pharmacist',
		'Dispenses medications and runs anticoagulation clinics at a rural service unit.',
		{
			employerName: 'Great Basin Service Unit',
			location: 'Schurz, NV',
			region: 'Sierra Nevada',
			sector: 'health'
		}
	),
	job(14, 'Public Health Nurse', 'Immunizations, prenatal visits and community clinics.', {
		employerName: 'Indian Health Service',
		location: 'Sacramento, CA',
		sector: 'health'
	}),
	job(
		15,
		'Non-Profit Program Manager',
		'Runs youth and family programs for a Native-led organization.',
		{
			employerName: 'Sierra Native Alliance Network',
			location: 'Sacramento, CA',
			sector: 'nonprofit',
			updatedAt: ago(40)
		}
	),
	job(16, 'Nonprofit Finance Director', 'Owns budgets, audits and grant compliance.', {
		employerName: 'Coyote Valley Community Fund',
		location: 'Ukiah, CA',
		sector: 'nonprofit',
		seniority: 'director',
		updatedAt: ago(38)
	}),
	job(
		17,
		'Software Developer',
		'Builds web and mobile apps for tribal language and health programs.',
		{
			employerName: 'Turtle Island Code Works',
			location: 'San José, CA',
			city: 'San José',
			state: 'CA',
			sector: 'technology',
			workArrangement: 'hybrid'
		}
	),
	job(
		18,
		'Tribal Court Legal Aid Attorney',
		'Represents families in ICWA, housing and benefits cases.',
		{
			employerName: 'Sierra Tribal Justice Project',
			location: 'Redding, CA',
			region: 'Northern California',
			sector: 'legal'
		}
	),
	job(
		21,
		'Washoe Language Teacher',
		'Teaches Washoe to adult learners and helps build curriculum.',
		{
			employerName: 'Great Basin Language Alliance',
			location: 'Gardnerville, NV',
			region: 'Sierra Nevada',
			sector: 'education',
			jobType: 'part-time'
		}
	),
	// No deadline but open until filled, so it never expires on its own.
	job(
		22,
		'Youth Program Coordinator',
		'Plans after-school, summer camp and culture night programs.',
		{
			employerName: 'Four Rivers Intertribal Council',
			location: 'Fresno, CA',
			applicationDeadline: null,
			openUntilFilled: true,
			createdAt: ago(120),
			publishedAt: ago(120),
			updatedAt: ago(45)
		}
	),
	job(
		23,
		'Construction Project Manager',
		'Oversees housing and clinic construction projects on tribal land.',
		{
			employerName: 'Owens Valley Tribal Builders',
			location: 'Bishop, CA',
			sector: 'construction'
		}
	)
];

const JOB_ROLES: [string, string, string, string, string][] = [
	[
		'Program Assistant',
		'Scheduling, records and community outreach for program staff.',
		'part-time',
		'nonprofit',
		'entry'
	],
	[
		'Executive Director',
		'Leads a Native-serving organization, its board and its funders.',
		'full-time',
		'nonprofit',
		'director'
	],
	[
		'Tribal Planner',
		'Coordinates land use, transportation and facility plans for the tribe.',
		'full-time',
		'government',
		'mid'
	],
	[
		'Environmental Director',
		'Manages the environmental office, water quality monitoring and EPA reporting.',
		'full-time',
		'environmental',
		'director'
	],
	[
		'Wildland Fire Crew Member',
		'Seasonal fuels reduction and fire suppression crew.',
		'temporary',
		'environmental',
		'entry'
	],
	[
		'Medical Assistant',
		'Rooms patients and supports providers at a tribal clinic.',
		'full-time',
		'health',
		'entry'
	],
	[
		'Dental Hygienist',
		'Cleanings, sealants and school outreach at a tribal dental clinic.',
		'full-time',
		'health',
		'mid'
	],
	[
		'Early Childhood Teacher',
		'Teaches in a tribal Head Start classroom with language integration.',
		'full-time',
		'education',
		'entry'
	],
	[
		'Language Apprentice',
		'Paid apprenticeship learning a tribal language from fluent speakers.',
		'fellowship',
		'education',
		'entry'
	],
	[
		'IT Support Specialist',
		'Help desk, networks and devices for tribal government offices.',
		'full-time',
		'technology',
		'mid'
	],
	[
		'GIS Analyst',
		'Maps cultural sites, land holdings and habitat for tribal programs.',
		'full-time',
		'technology',
		'mid'
	],
	[
		'Carpenter',
		'Residential construction and home repair crews.',
		'full-time',
		'construction',
		'mid'
	],
	[
		'Tribal Court Clerk',
		'Files cases, schedules hearings and assists the public.',
		'full-time',
		'legal',
		'entry'
	],
	[
		'Museum Collections Manager',
		'Cares for collections, loans and records at a tribal museum.',
		'full-time',
		'arts-culture',
		'mid'
	],
	[
		'Economic Development Manager',
		'Grows tribal enterprises and small business programs.',
		'full-time',
		'economic-development',
		'senior'
	],
	[
		'Communications Coordinator',
		'Newsletters, social media and press for a Native nonprofit.',
		'part-time',
		'nonprofit',
		'mid'
	],
	[
		'Summer Youth Intern',
		'Paid summer placements across tribal departments.',
		'internship',
		'government',
		'entry'
	],
	[
		'Grants Specialist',
		'Researches funders, drafts proposals and tracks reports.',
		'full-time',
		'government',
		'mid'
	],
	[
		'Accountant',
		'Payables, reconciliations and audit preparation.',
		'full-time',
		'government',
		'mid'
	]
];
const JOB_PLACES: [string, string][] = [
	['Sacramento, CA', 'California'],
	['Reno, NV', 'Sierra Nevada'],
	['Redding, CA', 'Northern California'],
	['Fresno, CA', 'California'],
	['Ukiah, CA', 'Northern California'],
	['Phoenix, AZ', 'National'],
	['Sonora, CA', 'Sierra Nevada'],
	['Eureka, CA', 'Northern California'],
	['Remote', 'Virtual']
];
const EMPLOYERS = [
	'Sierra Native Alliance Network',
	'Redwood Coast Native Community Center',
	'Valley Tribal Health Clinic',
	'Four Rivers Intertribal Council',
	'Great Basin Tribal Consortium',
	'Native Futures Workforce Board'
];

const fillerJobs = Array.from({ length: 39 }, (_, i) => {
	const [title, description, jobType, sector, seniority] = pick(JOB_ROLES, i);
	const [location, region] = pick(JOB_PLACES, i * 2 + 1);
	return job(101 + i, title, description, {
		jobType,
		sector,
		seniority,
		location,
		region,
		employerName: pick(EMPLOYERS, i),
		workArrangement: location === 'Remote' ? 'remote' : pick(['in-office', 'hybrid'], i),
		updatedAt: ago(1 + ((i * 7) % 60))
	});
});

export const corpusJobs: JobRow[] = [...handJobs, ...fillerJobs];

// ---------------------------------------------------------------- red pages

const arts = 'Traditional Arts (Beadwork / Basketry / Regalia)';
function business(n: number, name: string, description: string, extra: Partial<BusinessRow> = {}) {
	const row: BusinessRow = {
		slug: slug('rp', n),
		name,
		description,
		status: 'published',
		serviceType: 'Other',
		region: 'California',
		state: 'CA',
		updatedAt: ago(8 + ((n * 3) % 30)),
		...extra
	};
	return row;
}

const willow = 'Coiled and twined baskets, basketry classes and gathering trips.';
const handBusinesses: BusinessRow[] = [
	business(
		1,
		'Acorn Table Catering',
		'Native foods catering for weddings, conferences and community dinners.',
		{
			tribalAffiliation: 'Mono',
			city: 'Fresno',
			updatedAt: ago(40)
		}
	),
	business(
		2,
		'Sierra Harvest Kitchen',
		'Full-service catering featuring acorn soup, venison stew and berry cobbler.',
		{
			tribalAffiliation: 'Miwok',
			city: 'Mariposa',
			region: 'Sierra Nevada',
			updatedAt: ago(3)
		}
	),
	business(3, 'Frybread Café', 'Breakfast, frybread tacos and coffee near the Capitol.', {
		tribalAffiliation: 'Pomo',
		city: 'Sacramento'
	}),
	business(4, 'Luiseño Bird Song Supply', 'Gourd rattles, clapper sticks and song recordings.', {
		tribalAffiliation: 'Luiseño',
		city: 'Temecula'
	}),
	business(
		5,
		'Pala Mountain Native Plants',
		'Native plant nursery for restoration and home gardens.',
		{
			tribalAffiliation: 'Luiseno',
			city: 'Pala',
			serviceType: 'Eco-Cultural Restoration'
		}
	),
	business(6, 'Washoe Valley Woodworks', 'Cradleboards, furniture and custom cabinetry.', {
		tribalAffiliation: 'Washoe',
		city: 'Carson City',
		state: 'NV',
		region: 'Sierra Nevada',
		updatedAt: ago(30)
	}),
	business(7, 'Lake Country Beadwork', 'Beaded medallions, lanyards and custom orders.', {
		tribalAffiliation: 'Washoe',
		city: 'South Lake Tahoe',
		region: 'Sierra Nevada',
		serviceType: arts
	}),
	business(8, 'Carson Range Web Studio', 'Websites and online stores for Native artists.', {
		tribalAffiliation: 'Washoe',
		city: 'Minden',
		state: 'NV',
		region: 'Sierra Nevada',
		serviceType: 'Web Design & Development'
	}),
	business(9, 'Red Willow Basketry Studio', willow, {
		tribalAffiliation: 'Pomo',
		city: 'Lakeport',
		serviceType: arts,
		updatedAt: ago(36)
	}),
	business(10, 'Red Willow Basketry', willow, {
		status: 'rejected',
		serviceType: arts,
		updatedAt: ago(1)
	}),
	business(11, 'Red Willow Basketry', willow, {
		unlisted: true,
		serviceType: arts,
		updatedAt: ago(1)
	}),
	business(
		12,
		'Regalia Repair Studio',
		'Repairs and restores dance outfits, beadwork and feather work.',
		{
			tribalAffiliation: 'Maidu',
			city: 'Chico',
			region: 'Northern California',
			serviceType: arts,
			updatedAt: ago(50)
		}
	),
	business(
		13,
		'Ridge Line Land Services',
		'Fuel reduction and cultural burning across more than 1000 acres a year.',
		{
			tribalAffiliation: 'Maidu',
			city: 'Quincy',
			region: 'Sierra Nevada',
			serviceType: 'Eco-Cultural Restoration'
		}
	),
	business(
		14,
		'Thunderbird Construction',
		'100% Native-owned general contractor for homes, clinics and community buildings.',
		{
			tribalAffiliation: 'Paiute',
			city: 'Bishop'
		}
	),
	business(
		15,
		'Eagle Feather Printing',
		'100% Native-owned print shop for posters, programs and banners.',
		{
			tribalAffiliation: 'Chumash',
			city: 'Santa Ynez'
		}
	),
	business(16, 'Hawaiʻi Island Lei Makers', 'Fresh and dried lei for graduations and ceremonies.', {
		tribalAffiliation: 'Kānaka Maoli',
		city: 'Hilo',
		state: 'HI',
		region: 'National'
	}),
	business(
		17,
		'Uplands Coffee Roasters',
		'Small-batch coffee grown and roasted on Hawaii Island.',
		{
			tribalAffiliation: 'Kānaka Maoli',
			city: 'Hilo',
			state: 'HI',
			region: 'National'
		}
	),
	business(18, 'Benewah Trail Outfitters', 'Guided paddling, fishing trips and gear rentals.', {
		tribalAffiliation: "Coeur d'Alene",
		city: 'Plummer',
		state: 'ID',
		region: 'National'
	}),
	business(
		19,
		'Morning Light Consulting',
		'Strategic planning and evaluation for tribal programs.',
		{
			tribalAffiliation: 'Karuk',
			city: 'Yreka',
			region: 'Northern California',
			serviceType: 'Organizational Consulting'
		}
	),
	business(20, 'Klamath Bend Smokehouse', 'Smoked fish, jerky and seasonal river foods.', {
		tribalAffiliation: 'Karuk',
		city: 'Orleans',
		region: 'Northern California'
	}),
	business(
		21,
		'Native Nonprofit Bookkeeping',
		'Bookkeeping and audit prep for non-profit organizations and tribal programs.',
		{
			tribalAffiliation: 'Yurok',
			city: 'Eureka',
			region: 'Northern California',
			serviceType: 'Organizational Consulting'
		}
	),
	business(
		22,
		'Four Winds Community Services',
		'A Native-led non-profit offering food boxes and youth mentoring.',
		{
			tribalAffiliation: 'Kumeyaay',
			city: 'El Cajon',
			serviceType: 'Nonprofit'
		}
	),
	business(24, 'Pinyon Ridge Jewelry', 'Silver and turquoise jewelry made by a Diné family.', {
		tribalAffiliation: 'Diné',
		city: 'Gallup',
		state: 'NM',
		region: 'National',
		serviceType: 'Jewelry'
	}),
	business(
		25,
		'Sonoran Harvest Foods',
		'Tepary beans, cholla buds and desert foods from family farms.',
		{
			tribalAffiliation: "Tohono O'odham",
			city: 'Sells',
			state: 'AZ',
			region: 'National'
		}
	)
];

const BUSINESS_KINDS: [string, string, string][] = [
	[
		'Design Co.',
		'Web Design & Development',
		'Websites, branding and social media for tribes and Native businesses.'
	],
	['Beadworks', arts, 'Handmade beaded earrings, medallions and custom orders.'],
	[
		'Apparel',
		'Apparel & Accessories',
		'Screen-printed shirts, hoodies and ribbon skirts by Native artists.'
	],
	['Silversmiths', 'Jewelry', 'Hand-stamped silver and turquoise jewelry.'],
	['Media', 'News Media', 'Community news, podcasts and video production covering Native issues.'],
	[
		'Consulting',
		'Organizational Consulting',
		'Strategic planning, board training and evaluation for tribal programs.'
	],
	[
		'Restoration',
		'Eco-Cultural Restoration',
		'Native plant restoration, erosion control and cultural landscape care.'
	],
	['Bakery', 'Other', 'Frybread, pies and traditional desserts made fresh daily.'],
	['Roofing', 'Other', 'Licensed roofing and solar-ready reroofs for homes and tribal buildings.']
];
const BUSINESS_PREFIXES = [
	'Cedar',
	'Obsidian',
	'Manzanita',
	'Tule',
	'Juniper',
	'Condor',
	'Bear Creek',
	'Granite',
	'Sagebrush',
	'Blue Heron',
	'Elk Valley',
	'Quail Ridge'
];
const TRIBES = ['Miwok', 'Maidu', 'Paiute', 'Pomo', 'Yurok', 'Hupa', 'Chumash', 'Kumeyaay', 'Mono'];
const BUSINESS_CITIES: [string, string, string][] = [
	['Sacramento', 'CA', 'California'],
	['Auburn', 'CA', 'Sierra Nevada'],
	['Eureka', 'CA', 'Northern California'],
	['Santa Rosa', 'CA', 'California'],
	['Reno', 'NV', 'Sierra Nevada'],
	['Fresno', 'CA', 'California'],
	['San Diego', 'CA', 'California'],
	['Redding', 'CA', 'Northern California'],
	['Ukiah', 'CA', 'Northern California'],
	['Mariposa', 'CA', 'Sierra Nevada']
];

// (i % 12, i % 9) is unique for i < 36, so every name is distinct.
const fillerBusinesses = Array.from({ length: 36 }, (_, i) => {
	const [suffix, serviceType, description] = pick(BUSINESS_KINDS, i);
	const [city, state, region] = pick(BUSINESS_CITIES, i);
	return business(101 + i, `${pick(BUSINESS_PREFIXES, i)} ${suffix}`, description, {
		serviceType,
		city,
		state,
		region,
		tribalAffiliation: pick(TRIBES, i),
		updatedAt: ago(1 + ((i * 9) % 75))
	});
});

export const corpusBusinesses: BusinessRow[] = [...handBusinesses, ...fillerBusinesses];

// ---------------------------------------------------------------- toolbox

function resource(n: number, title: string, description: string, extra: Partial<ResourceRow> = {}) {
	const row: ResourceRow = {
		slug: slug('tb', n),
		title,
		description,
		status: 'published',
		resourceType: 'Guide',
		mediaType: 'Toolkit',
		category: 'Other',
		updatedAt: ago(8 + ((n * 3) % 30)),
		...extra
	};
	return row;
}

const sovereignty =
	'Templates and policies for tribes governing their own data and research partnerships.';
const handResources: ResourceRow[] = [
	resource(
		1,
		'Grant Writing Basics',
		'How to write a need statement, logic model and budget narrative.',
		{
			sourceName: 'Sierra Native Capacity Lab',
			category: 'Economic Development',
			updatedAt: ago(40)
		}
	),
	resource(
		2,
		'Writing Successful Grants',
		'A step-by-step guide to proposals that win, with sample grant narratives.',
		{
			sourceName: 'Native Futures Research Group',
			category: 'Economic Development',
			updatedAt: ago(2)
		}
	),
	resource(
		4,
		'Language Revitalization Toolkit',
		'Planning a master-apprentice program, language nests and recordings.',
		{
			sourceName: 'Great Basin Language Alliance',
			category: 'Cultural Regeneration',
			updatedAt: ago(30)
		}
	),
	resource(
		5,
		'Indian Child Welfare Act Guide for Families',
		'Your rights when a Native child is in a custody or foster case.',
		{
			mediaType: 'Policy Document',
			category: 'Reconciliation & Equity',
			resourceType: 'Policy Document'
		}
	),
	resource(
		6,
		'ICWA Advocacy Toolkit',
		'Checklists and letter templates for tribal advocates in state court.',
		{
			category: 'Reconciliation & Equity'
		}
	),
	resource(
		7,
		'Traditional Ecological Knowledge in Fire Planning',
		'How tribes bring fire knowledge into forest plans.',
		{
			mediaType: 'Report / White Paper',
			category: 'Land & Water Guardianship',
			resourceType: 'Report'
		}
	),
	resource(
		8,
		'TEK Field Notebook for Youth Stewards',
		'Observation pages for plants, animals and seasons.',
		{
			category: 'Land & Water Guardianship'
		}
	),
	resource(
		9,
		'Native American Graves Protection and Repatriation Act Consultation Handbook',
		'Step-by-step consultation and claims guidance for tribal historic preservation offices.',
		{
			mediaType: 'Policy Document',
			category: 'Cultural Regeneration',
			resourceType: 'Policy Document'
		}
	),
	resource(
		10,
		'NAGPRA Inventory Checklist',
		'Track museum inventories, notices and repatriation requests.',
		{
			category: 'Cultural Regeneration'
		}
	),
	resource(
		11,
		'Tohono O’odham Desert Foods Guide',
		'Harvest calendar and recipes for saguaro fruit, cholla and tepary beans.',
		{
			category: 'Food Sovereignty',
			author: 'Desert Table Collective'
		}
	),
	resource(
		13,
		'Kānaka Maoli Land Tenure Primer',
		'Ahupuaʻa, kuleana lands and how Hawaiian land tenure works today.',
		{
			mediaType: 'Report / White Paper',
			category: 'Land & Water Guardianship',
			resourceType: 'Report'
		}
	),
	resource(
		14,
		'Tribal Budget Template (Spreadsheet)',
		'Download tribal_budget_template.xlsx to plan a department budget by funding source.',
		{
			category: 'Tribal Allies',
			resourceType: 'Template',
			contentMode: 'file'
		}
	),
	resource(
		15,
		'Harbor Seal Monitoring Report',
		'Five years of haul-out counts on the north coast.',
		{
			mediaType: 'Report / White Paper',
			category: 'Land & Water Guardianship',
			resourceType: 'Report'
		}
	),
	resource(
		16,
		'Drought Planning Guide for Tribal Water Systems',
		'Water shortage stages, conservation rules and emergency supply.',
		{
			category: 'Land & Water Guardianship',
			updatedAt: ago(60)
		}
	),
	resource(
		17,
		'Climate Adaptation Plan Template',
		'Covers drought, heat and flood risk in one planning workbook.',
		{
			category: 'Land & Water Guardianship',
			body: 'Section 3 walks through drought scenarios and water supply triggers.',
			updatedAt: ago(1)
		}
	),
	resource(
		18,
		'Groundwater Basics for Tribal Utilities',
		'Wells, aquifers and monitoring during drought years.',
		{
			category: 'Land & Water Guardianship',
			updatedAt: ago(3)
		}
	),
	resource(19, 'Rangeland Management Handbook', 'Grazing plans for tribal lands.', {
		category: 'Land & Water Guardianship',
		body: 'Includes a drought response chapter on stocking rates and water hauling.',
		updatedAt: ago(5)
	}),
	resource(20, 'Tribal Data Sovereignty Toolkit (2nd Edition)', sovereignty, {
		category: 'Reconciliation & Equity',
		updatedAt: ago(33)
	}),
	resource(21, 'Tribal Data Sovereignty Toolkit', sovereignty, {
		status: 'draft',
		updatedAt: ago(1)
	}),
	resource(22, 'Tribal Data Sovereignty Toolkit', sovereignty, {
		status: 'pending',
		updatedAt: ago(1)
	}),
	resource(
		23,
		'BIA Fee-to-Trust Application Checklist',
		'Documents, title work and environmental review for trust land applications.',
		{
			mediaType: 'Policy Document',
			category: 'Tribal Allies',
			resourceType: 'Policy Document'
		}
	),
	resource(
		25,
		'Eel River Lamprey Harvest Notes',
		'Oral histories and harvest records for Pacific lamprey.',
		{
			sourceName: 'Klamath River Knowledge Collective',
			category: 'Food Sovereignty'
		}
	),
	resource(
		26,
		'Riverbank Willow Gathering Guide',
		'When and how to gather and store willow shoots.',
		{
			sourceName: 'Klamath River Knowledge Collective',
			category: 'Cultural Regeneration'
		}
	),
	resource(
		27,
		'Language Nest Starter Guide',
		'Setting up an immersion preschool room with elders and parents.',
		{
			sourceName: 'Great Basin Language Alliance',
			category: 'Cultural Regeneration',
			updatedAt: ago(24)
		}
	)
];

const RESOURCE_TOPICS: [string, string, string, string, string][] = [
	[
		'Guide to Tribal Consultation',
		'Steps for agencies and tribes to plan government-to-government consultation.',
		'Policy Document',
		'Tribal Allies',
		'Guide'
	],
	[
		'Starting a Native-Owned Business',
		'Licensing, business plans and certification for Native entrepreneurs.',
		'Toolkit',
		'Indigenous Economic Futures',
		'Toolkit'
	],
	[
		'Food Sovereignty Map of California',
		'Map of tribal food programs, seed banks and community gardens.',
		'Map / GIS',
		'Food Sovereignty',
		'Map'
	],
	[
		'Voices from the Sierra (Podcast)',
		'Conversations with Sierra Nevada tribal leaders, artists and land stewards.',
		'Podcast',
		'Cultural Regeneration',
		'Podcast'
	],
	[
		'Tribal Energy Sovereignty Report',
		'Survey of tribal utilities, solar projects and energy policy barriers.',
		'Report / White Paper',
		'Economic Development',
		'Report'
	],
	[
		'Land Back Case Studies',
		'Land returns to tribes, including conservation easements and co-management.',
		'Report / White Paper',
		'Land & Water Guardianship',
		'Report'
	],
	[
		'Cultural Fire Video Series',
		'Practitioners explain cultural fire, seasonality and tending.',
		'Video',
		'Land & Water Guardianship',
		'Video'
	],
	[
		'Native Youth Mental Health Resource List',
		'Crisis lines, culturally grounded counseling and peer support.',
		'Website / Organization',
		'Reconciliation & Equity',
		'Article'
	],
	[
		'Tribal Procurement Policy Template',
		'Model procurement policy for tribal governments and enterprises.',
		'Policy Document',
		'Tribal Allies',
		'Template'
	],
	[
		'Indigenous Data Primer',
		'Data governance principles for tribal programs and researchers.',
		'Report / White Paper',
		'Reconciliation & Equity',
		'Guide'
	],
	[
		'Housing Needs Assessment Toolkit',
		'Survey templates and analysis steps for tribal housing needs assessments.',
		'Toolkit',
		'Economic Development',
		'Toolkit'
	],
	[
		'Seed Saving Handbook',
		'Collect, dry and store seeds of traditional food crops.',
		'Toolkit',
		'Food Sovereignty',
		'Guide'
	],
	[
		'Native Language Apps Review',
		'Comparison of apps communities use for language learning.',
		'News Article',
		'Cultural Regeneration',
		'Article'
	],
	[
		'Water Quality Monitoring Manual',
		'Field protocols for sampling streams and lakes on tribal lands.',
		'Toolkit',
		'Land & Water Guardianship',
		'Guide'
	],
	[
		'Tribal Broadband Planning Guide',
		'Mapping coverage gaps and planning tribal internet networks.',
		'Toolkit',
		'Economic Development',
		'Guide'
	],
	[
		'Repatriation Stories (Podcast)',
		'Episodes on returning ancestors and belongings home.',
		'Podcast',
		'Cultural Regeneration',
		'Podcast'
	],
	[
		'Co-Management Agreements Report',
		'Tribal co-management of parks, forests and fisheries.',
		'Report / White Paper',
		'Land & Water Guardianship',
		'Report'
	],
	[
		'Small Business Financing Options',
		'CDFI loans, microloans and grants for Native businesses.',
		'Website / Organization',
		'Indigenous Economic Futures',
		'Article'
	],
	[
		'Elder Interview Guide',
		'Questions and consent forms for recording oral histories with elders.',
		'Toolkit',
		'Cultural Regeneration',
		'Guide'
	],
	[
		'Wildfire Smoke and Health Fact Sheet',
		'Protecting elders and children during smoke events.',
		'Other',
		'Reconciliation & Equity',
		'Article'
	],
	[
		'Tribal Tourism Strategy Report',
		'Market research and planning steps for tribal cultural tourism.',
		'Report / White Paper',
		'Economic Development',
		'Report'
	],
	[
		'Native Plant Propagation Guide',
		'Growing fiber and food plants from cuttings and seed.',
		'Toolkit',
		'Land & Water Guardianship',
		'Guide'
	],
	[
		'Restorative Justice in Tribal Courts',
		'Peacemaking and healing-to-wellness courts.',
		'Policy Document',
		'Reconciliation & Equity',
		'Article'
	],
	[
		'Climate Vulnerability Assessment Worksheet',
		'Ranking climate risks to tribal resources.',
		'Toolkit',
		'Land & Water Guardianship',
		'Template'
	],
	[
		'Native Artist Pricing Worksheet',
		'Price work, track materials and plan sales.',
		'Toolkit',
		'Indigenous Economic Futures',
		'Template'
	],
	[
		'Tribal Enterprise Governance Guide',
		'Boards, charters and conflict policies that separate business and politics.',
		'Policy Document',
		'Tribal Allies',
		'Guide'
	],
	[
		'Traditional Foods Cookbook',
		'Recipes using acorn, salmon, pine nuts and seasonal greens.',
		'Other',
		'Food Sovereignty',
		'Article'
	],
	[
		'Fisheries Data Dashboard',
		'Interactive dashboard of salmon counts and river flows.',
		'Map / GIS',
		'Land & Water Guardianship',
		'Map'
	],
	[
		'Native Student College Guide',
		'Applying to college, financial aid and campus Native centers.',
		'Website / Organization',
		'Reconciliation & Equity',
		'Guide'
	],
	[
		'Tribal Transportation Safety Plan Template',
		'Crash data, priorities and project lists for reservation roads.',
		'Policy Document',
		'Tribal Allies',
		'Template'
	],
	[
		'Community Health Worker Training Video',
		'Home visit skills and motivational interviewing.',
		'Video',
		'Reconciliation & Equity',
		'Video'
	],
	[
		'Allyship Guide for Local Governments',
		'How cities and counties can build lasting relationships with tribes.',
		'Policy Document',
		'Tribal Allies',
		'Guide'
	],
	[
		'Indigenous Economies Reading List',
		'Books and articles on Native economic history and futures.',
		'Other',
		'Indigenous Economic Futures',
		'Article'
	],
	[
		'Tribal Cybersecurity Checklist',
		'Backups, passwords and incident response for small tribal offices.',
		'Toolkit',
		'Tribal Allies',
		'Toolkit'
	],
	[
		'Native Food Business Guide',
		'Permits, commercial kitchens and pricing for Native food entrepreneurs.',
		'Toolkit',
		'Indigenous Economic Futures',
		'Guide'
	],
	[
		'Oral History Archive Video',
		'Recorded interviews with Sierra Nevada elders.',
		'Video',
		'Cultural Regeneration',
		'Video'
	]
];
const SOURCES = [
	'Pacific Tribal Policy Institute',
	'Native Futures Research Group',
	'California Tribal Lands Network',
	'Indigenous Economies Project',
	'Four Directions Media Lab'
];

const fillerResources = RESOURCE_TOPICS.map(
	([title, description, mediaType, category, resourceType], i) =>
		resource(101 + i, title, description, {
			mediaType,
			category,
			resourceType,
			sourceName: pick(SOURCES, i),
			publishDate: ago(30 + ((i * 37) % 900)),
			updatedAt: ago(1 + ((i * 8) % 70))
		})
);

export const corpusResources: ResourceRow[] = [...handResources, ...fillerResources];

// ---------------------------------------------------------------- cases

export type SearchCaseKind =
	| 'exact-title'
	| 'partial-word'
	| 'two-words'
	| 'org-or-tribe'
	| 'place'
	| 'abbreviation'
	| 'accent'
	| 'apostrophe'
	| 'typo'
	| 'wildcard'
	| 'empty'
	| 'hidden'
	| 'plural-hyphen'
	| 'title-vs-body';

export type SearchCase = {
	id: string;
	q: string;
	scope: 'all' | 'events' | 'funding' | 'jobs' | 'redpages' | 'toolbox';
	kind: SearchCaseKind;
	/** Slug a person expects as the very first result. */
	first?: string;
	/** Slugs expected within the first `within` results, any order. */
	top?: string[];
	/** Default 5. */
	within?: number;
	/** Slugs that must not appear anywhere. */
	absent?: string[];
	note: string;
};

const HIDDEN = {
	events: ['sr-ev-005', 'sr-ev-006', 'sr-ev-016', 'sr-ev-017', 'sr-ev-033', 'sr-ev-034'],
	funding: ['sr-fu-002', 'sr-fu-003', 'sr-fu-004', 'sr-fu-020'],
	jobs: ['sr-jo-005', 'sr-jo-006', 'sr-jo-007', 'sr-jo-008'],
	redpages: ['sr-rp-010', 'sr-rp-011'],
	toolbox: ['sr-tb-021', 'sr-tb-022']
};
/** Every row that must never show in public search. */
export const HIDDEN_SLUGS = Object.values(HIDDEN).flat();
const powwows = ['sr-ev-007', 'sr-ev-008', 'sr-ev-009'];

export const SEARCH_CASES: SearchCase[] = [
	// exact-title
	{
		id: 'exact-basket-weaving',
		q: 'Basket Weaving Workshop',
		scope: 'events',
		kind: 'exact-title',
		first: 'sr-ev-001',
		top: ['sr-ev-002', 'sr-ev-003'],
		note: 'Exact title first; the youth and intro variants close behind.'
	},
	{
		id: 'exact-grant-writing-basics',
		q: 'Grant Writing Basics',
		scope: 'all',
		kind: 'exact-title',
		first: 'sr-tb-001',
		top: ['sr-ev-018'],
		note: 'Exact toolbox title beats an event that only starts with it.'
	},
	{
		id: 'exact-housing-coordinator',
		q: 'Tribal Housing Coordinator',
		scope: 'jobs',
		kind: 'exact-title',
		first: 'sr-jo-001',
		top: ['sr-jo-002', 'sr-jo-003'],
		note: 'Exact title first even though the near duplicates are newer.'
	},
	{
		id: 'exact-acorn-demo',
		q: 'Acorn Processing Demonstration',
		scope: 'all',
		kind: 'exact-title',
		first: 'sr-ev-024',
		note: 'Single exact event title across all sections.'
	},
	{
		id: 'exact-language-toolkit',
		q: 'Language Revitalization Toolkit',
		scope: 'all',
		kind: 'exact-title',
		first: 'sr-tb-004',
		top: ['sr-fu-017'],
		note: 'Exact toolbox title must beat a newer, similar funding title.'
	},
	// partial-word
	{
		id: 'partial-weav',
		q: 'weav',
		scope: 'events',
		kind: 'partial-word',
		top: ['sr-ev-001', 'sr-ev-002', 'sr-ev-003', 'sr-ev-021'],
		note: 'Typing the start of "weaving" finds the weaving events.'
	},
	{
		id: 'partial-fisher',
		q: 'fisher',
		scope: 'jobs',
		kind: 'partial-word',
		first: 'sr-jo-011',
		note: 'Prefix of "Fisheries" in a title.'
	},
	{
		id: 'partial-lang',
		q: 'lang',
		scope: 'toolbox',
		kind: 'partial-word',
		top: ['sr-tb-004', 'sr-tb-027'],
		note: 'Titles starting with "Language" come first.'
	},
	{
		id: 'partial-cater',
		q: 'cater',
		scope: 'all',
		kind: 'partial-word',
		first: 'sr-rp-001',
		top: ['sr-rp-002'],
		note: 'Title "Catering" beats a description mention.'
	},
	// two-words
	{
		id: 'two-grant-writing',
		q: 'grant writing',
		scope: 'toolbox',
		kind: 'two-words',
		first: 'sr-tb-001',
		top: ['sr-tb-002'],
		note: 'Phrase in title first; the reversed "Writing ... Grants" title close behind.'
	},
	{
		id: 'two-writing-grants',
		q: 'writing grants',
		scope: 'all',
		kind: 'two-words',
		first: 'sr-tb-002',
		top: ['sr-tb-001', 'sr-ev-018'],
		note: 'Words separated in the title; reversed order should still rank grant writing items.'
	},
	{
		id: 'two-burning-cultural',
		q: 'burning cultural',
		scope: 'events',
		kind: 'two-words',
		first: 'sr-ev-004',
		top: ['sr-ev-030'],
		note: 'Reversed word order of "Cultural Burning".'
	},
	{
		id: 'two-housing-tribal',
		q: 'housing tribal',
		scope: 'funding',
		kind: 'two-words',
		first: 'sr-fu-007',
		top: ['sr-fu-008'],
		note: 'Reversed word order of "Tribal Housing".'
	},
	// org-or-tribe
	{
		id: 'org-employer',
		q: 'Feather River Tribal Health',
		scope: 'jobs',
		kind: 'org-or-tribe',
		top: ['sr-jo-009', 'sr-jo-010'],
		note: 'Employer name only, never in the title.'
	},
	{
		id: 'org-tribe-washoe',
		q: 'Washoe',
		scope: 'redpages',
		kind: 'org-or-tribe',
		first: 'sr-rp-006',
		top: ['sr-rp-007', 'sr-rp-008'],
		note: 'Name match first, then businesses whose tribal affiliation is Washoe.'
	},
	{
		id: 'org-funder',
		q: 'Golden Oak Community Foundation',
		scope: 'all',
		kind: 'org-or-tribe',
		top: ['sr-fu-005', 'sr-fu-006'],
		note: 'Funder name only.'
	},
	{
		id: 'org-source',
		q: 'Klamath River Knowledge Collective',
		scope: 'all',
		kind: 'org-or-tribe',
		top: ['sr-tb-025', 'sr-tb-026'],
		note: 'Toolbox source name only.'
	},
	{
		id: 'org-tribe-karuk',
		q: 'Karuk',
		scope: 'all',
		kind: 'org-or-tribe',
		top: ['sr-ev-028', 'sr-rp-019', 'sr-rp-020'],
		within: 6,
		note: 'Host org and tribal affiliation, never in titles.'
	},
	// place
	{
		id: 'place-bishop',
		q: 'Bishop',
		scope: 'events',
		kind: 'place',
		top: ['sr-ev-008', 'sr-ev-022', 'sr-ev-023'],
		note: 'Events located in Bishop, CA.'
	},
	{
		id: 'place-arcata',
		q: 'Arcata',
		scope: 'jobs',
		kind: 'place',
		top: ['sr-jo-011', 'sr-jo-012'],
		note: 'City only in location fields.'
	},
	{
		id: 'place-hilo',
		q: 'Hilo',
		scope: 'all',
		kind: 'place',
		top: ['sr-ev-009', 'sr-rp-016', 'sr-rp-017'],
		note: 'Event title plus two businesses whose city is Hilo.'
	},
	{
		id: 'place-tahoe',
		q: 'Tahoe',
		scope: 'all',
		kind: 'place',
		top: ['sr-ev-001', 'sr-rp-007'],
		note: 'Tahoe City event and a South Lake Tahoe business.'
	},
	// abbreviation
	{
		id: 'abbr-bia',
		q: 'BIA',
		scope: 'all',
		kind: 'abbreviation',
		top: ['sr-tb-023', 'sr-fu-014'],
		absent: ['sr-ev-026'],
		note: 'Spelled-out funder counts; "Columbia" must not match.'
	},
	{
		id: 'abbr-ihs-spelled',
		q: 'Indian Health Service',
		scope: 'jobs',
		kind: 'abbreviation',
		top: ['sr-jo-014', 'sr-jo-013'],
		note: 'Spelled out finds the "IHS" title too.'
	},
	{
		id: 'abbr-icwa',
		q: 'ICWA',
		scope: 'toolbox',
		kind: 'abbreviation',
		top: ['sr-tb-006', 'sr-tb-005'],
		note: 'Abbreviation finds the spelled-out Act guide.'
	},
	{
		id: 'abbr-tek',
		q: 'TEK',
		scope: 'toolbox',
		kind: 'abbreviation',
		top: ['sr-tb-008', 'sr-tb-007'],
		note: 'TEK means Traditional Ecological Knowledge.'
	},
	{
		id: 'abbr-mmiw',
		q: 'MMIW',
		scope: 'events',
		kind: 'abbreviation',
		top: ['sr-ev-020', 'sr-ev-019'],
		note: 'Vigil and the spelled-out awareness walk.'
	},
	{
		id: 'abbr-rfp',
		q: 'RFP',
		scope: 'funding',
		kind: 'abbreviation',
		top: ['sr-fu-010', 'sr-fu-009'],
		note: 'RFP finds "Request for Proposals".'
	},
	{
		id: 'abbr-request-for-proposals',
		q: 'request for proposals',
		scope: 'all',
		kind: 'abbreviation',
		top: ['sr-fu-009', 'sr-fu-010'],
		note: 'Spelled out finds "RFP:" title.'
	},
	{
		id: 'abbr-nagpra-spelled',
		q: 'Native American Graves Protection and Repatriation Act',
		scope: 'toolbox',
		kind: 'abbreviation',
		top: ['sr-tb-009', 'sr-tb-010'],
		note: 'Spelled out finds the NAGPRA checklist.'
	},
	{
		id: 'abbr-hud',
		q: 'HUD',
		scope: 'all',
		kind: 'abbreviation',
		top: ['sr-fu-008', 'sr-fu-007'],
		note: 'HUD finds Housing and Urban Development funder.'
	},
	{
		id: 'abbr-tanf',
		q: 'TANF',
		scope: 'funding',
		kind: 'abbreviation',
		top: ['sr-fu-015'],
		note: 'Only spelled out in the description.'
	},
	// accent
	{
		id: 'accent-luiseno-plain',
		q: 'Luiseno',
		scope: 'redpages',
		kind: 'accent',
		top: ['sr-rp-004', 'sr-rp-005'],
		note: 'No tilde typed; one item spelled with ñ.'
	},
	{
		id: 'accent-luiseno-marked',
		q: 'Luiseño',
		scope: 'all',
		kind: 'accent',
		top: ['sr-rp-004', 'sr-rp-005'],
		note: 'Tilde typed; one item stored without it.'
	},
	{
		id: 'accent-dine',
		q: 'Dine',
		scope: 'all',
		kind: 'accent',
		top: ['sr-ev-021', 'sr-rp-024'],
		note: 'Diné without the accent.'
	},
	{
		id: 'accent-san-jose',
		q: 'San Jose',
		scope: 'jobs',
		kind: 'accent',
		first: 'sr-jo-017',
		note: 'Location stored as San José.'
	},
	{
		id: 'accent-cafe',
		q: 'cafe',
		scope: 'redpages',
		kind: 'accent',
		first: 'sr-rp-003',
		note: 'Name stored as Café.'
	},
	{
		id: 'accent-canon-city',
		q: 'Canon City',
		scope: 'all',
		kind: 'accent',
		top: ['sr-ev-027'],
		note: 'Location stored as Cañon City.'
	},
	{
		id: 'accent-kanaka',
		q: 'Kanaka Maoli',
		scope: 'toolbox',
		kind: 'accent',
		first: 'sr-tb-013',
		note: 'Title stored with a macron.'
	},
	{
		id: 'accent-espanola',
		q: 'Espanola',
		scope: 'events',
		kind: 'accent',
		top: ['sr-ev-035'],
		note: 'Location stored as Española.'
	},
	// apostrophe
	{
		id: 'apos-oodham-straight',
		q: "Tohono O'odham",
		scope: 'all',
		kind: 'apostrophe',
		top: ['sr-tb-011', 'sr-rp-025'],
		note: 'Straight apostrophe typed; toolbox title uses a curly one.'
	},
	{
		id: 'apos-coeur-dalene-curly',
		q: 'Coeur d’Alene',
		scope: 'redpages',
		kind: 'apostrophe',
		top: ['sr-rp-018'],
		note: 'Curly apostrophe typed; stored straight.'
	},
	{
		id: 'apos-childrens',
		q: 'Childrens story hour',
		scope: 'events',
		kind: 'apostrophe',
		first: 'sr-ev-022',
		note: 'No apostrophe typed; title has Children’s.'
	},
	{
		id: 'apos-elders-straight',
		q: "Elders' nutrition",
		scope: 'funding',
		kind: 'apostrophe',
		first: 'sr-fu-011',
		note: 'Straight apostrophe typed; title has Elders’.'
	},
	{
		id: 'apos-hawaii-plain',
		q: 'Hawaii',
		scope: 'all',
		kind: 'apostrophe',
		top: ['sr-rp-016', 'sr-rp-017'],
		note: 'Without the ʻokina finds Hawaiʻi.'
	},
	{
		id: 'apos-hawaii-okina',
		q: 'Hawaiʻi',
		scope: 'redpages',
		kind: 'apostrophe',
		top: ['sr-rp-016', 'sr-rp-017'],
		note: 'With the ʻokina still finds plain Hawaii.'
	},
	{
		id: 'apos-oahu',
		q: 'Oahu',
		scope: 'events',
		kind: 'apostrophe',
		top: ['sr-ev-025'],
		note: 'Location stored as Oʻahu.'
	},
	// typo
	{
		id: 'typo-baskt-weaving',
		q: 'baskt weaving',
		scope: 'events',
		kind: 'typo',
		first: 'sr-ev-001',
		top: ['sr-ev-002', 'sr-ev-003'],
		note: 'Dropped letter.'
	},
	{
		id: 'typo-scolarship',
		q: 'scolarship',
		scope: 'funding',
		kind: 'typo',
		top: ['sr-fu-005', 'sr-fu-006'],
		note: 'Dropped letter.'
	},
	{
		id: 'typo-tribl-housing',
		q: 'tribl housing',
		scope: 'all',
		kind: 'typo',
		top: ['sr-fu-007', 'sr-jo-001'],
		within: 8,
		note: 'Dropped letter across sections.'
	},
	{
		id: 'typo-garnt-writing',
		q: 'garnt writing',
		scope: 'toolbox',
		kind: 'typo',
		first: 'sr-tb-001',
		top: ['sr-tb-002'],
		note: 'Transposed letters.'
	},
	{
		id: 'typo-powow',
		q: 'powow',
		scope: 'events',
		kind: 'typo',
		top: powwows,
		note: 'Dropped letter.'
	},
	{
		id: 'typo-langauge',
		q: 'langauge revitalization',
		scope: 'all',
		kind: 'typo',
		top: ['sr-tb-004', 'sr-fu-017'],
		note: 'Transposed letters.'
	},
	// wildcard
	{
		id: 'wild-100-percent',
		q: '100%',
		scope: 'redpages',
		kind: 'wildcard',
		top: ['sr-rp-014', 'sr-rp-015'],
		absent: ['sr-rp-013'],
		note: 'Literal %; must not match "1000 acres".'
	},
	{
		id: 'wild-50-percent',
		q: '50%',
		scope: 'funding',
		kind: 'wildcard',
		top: ['sr-fu-012'],
		absent: ['sr-fu-013'],
		note: 'Literal %; must not match "500 seedling kits".'
	},
	{
		id: 'wild-underscore-file',
		q: 'tribal_budget_template',
		scope: 'all',
		kind: 'wildcard',
		first: 'sr-tb-014',
		note: 'File-like name with underscores.'
	},
	{
		id: 'wild-underscore-alone',
		q: '_',
		scope: 'all',
		kind: 'wildcard',
		absent: ['sr-ev-001', 'sr-fu-005', 'sr-jo-001', 'sr-rp-001', 'sr-tb-001'],
		note: 'A lone _ is not "any character".'
	},
	{
		id: 'wild-a-underscore-b',
		q: 'a_b',
		scope: 'toolbox',
		kind: 'wildcard',
		absent: ['sr-tb-015'],
		note: '"Harbor" contains a?b but not a_b.'
	},
	{
		id: 'wild-percent-alone',
		q: '%',
		scope: 'jobs',
		kind: 'wildcard',
		absent: ['sr-jo-001', 'sr-jo-004', 'sr-jo-009'],
		note: 'A lone % is not "match everything".'
	},
	// empty
	{
		id: 'empty-all',
		q: '',
		scope: 'all',
		kind: 'empty',
		absent: HIDDEN_SLUGS,
		note: 'Browsing everything never shows hidden or expired rows.'
	},
	{
		id: 'empty-jobs',
		q: '',
		scope: 'jobs',
		kind: 'empty',
		absent: HIDDEN.jobs,
		note: 'Expired, unlisted, closed and stale jobs stay out.'
	},
	{
		id: 'empty-events',
		q: '',
		scope: 'events',
		kind: 'empty',
		absent: HIDDEN.events,
		note: 'Past, cancelled, draft, pending and unlisted events stay out.'
	},
	{
		id: 'empty-funding',
		q: '',
		scope: 'funding',
		kind: 'empty',
		absent: HIDDEN.funding,
		note: 'Closed and rejected funding stays out.'
	},
	// hidden
	{
		id: 'hidden-cultural-burning',
		q: 'Cultural Burning Workshop',
		scope: 'events',
		kind: 'hidden',
		first: 'sr-ev-004',
		absent: ['sr-ev-005', 'sr-ev-006'],
		note: 'Past all-day copy and draft copy stay out.'
	},
	{
		id: 'hidden-round-valley',
		q: 'Round Valley Big Time',
		scope: 'all',
		kind: 'hidden',
		first: 'sr-ev-015',
		absent: ['sr-ev-016', 'sr-ev-017'],
		note: 'Ended timed event and cancelled event stay out.'
	},
	{
		id: 'hidden-nr-technician',
		q: 'Natural Resources Technician',
		scope: 'jobs',
		kind: 'hidden',
		first: 'sr-jo-004',
		absent: HIDDEN.jobs,
		note: 'Expired, unlisted, stale and closed copies stay out; the no-deadline one shows.'
	},
	{
		id: 'hidden-climate-grant',
		q: 'Tribal Climate Resilience Grant',
		scope: 'all',
		kind: 'hidden',
		first: 'sr-fu-001',
		absent: ['sr-fu-002', 'sr-fu-003', 'sr-fu-004'],
		note: 'Rolling program shows despite a past deadline; closed and rejected copies stay out.'
	},
	{
		id: 'hidden-red-willow',
		q: 'Red Willow Basketry',
		scope: 'redpages',
		kind: 'hidden',
		first: 'sr-rp-009',
		absent: ['sr-rp-010', 'sr-rp-011'],
		note: 'Rejected and unlisted exact names stay out.'
	},
	{
		id: 'hidden-data-sovereignty',
		q: 'Tribal Data Sovereignty Toolkit',
		scope: 'all',
		kind: 'hidden',
		first: 'sr-tb-020',
		absent: ['sr-tb-021', 'sr-tb-022'],
		note: 'Draft and pending exact titles stay out.'
	},
	{
		id: 'hidden-washoe-immersion',
		q: 'Washoe Language Immersion Weekend',
		scope: 'all',
		kind: 'hidden',
		first: 'sr-ev-031',
		absent: ['sr-ev-033', 'sr-ev-034'],
		note: 'Unlisted and pending copies stay out.'
	},
	{
		id: 'hidden-open-until-filled',
		q: 'Youth Program Coordinator',
		scope: 'jobs',
		kind: 'hidden',
		first: 'sr-jo-022',
		note: 'Old job with no deadline but open until filled still shows.'
	},
	{
		id: 'hidden-native-arts-fellowship',
		q: 'Native Arts Fellowship',
		scope: 'funding',
		kind: 'hidden',
		first: 'sr-fu-016',
		absent: ['sr-fu-020'],
		note: 'Closed-status copy stays out.'
	},
	// plural-hyphen
	{
		id: 'plural-pow-wow',
		q: 'pow wow',
		scope: 'events',
		kind: 'plural-hyphen',
		top: powwows,
		note: 'Powwow, Pow-Wow and Pow Wow are one word.'
	},
	{
		id: 'plural-pow-hyphen',
		q: 'pow-wow',
		scope: 'events',
		kind: 'plural-hyphen',
		top: powwows,
		note: 'Hyphenated form finds all spellings.'
	},
	{
		id: 'plural-powwows',
		q: 'powwows',
		scope: 'all',
		kind: 'plural-hyphen',
		top: powwows,
		note: 'Plural finds singular titles.'
	},
	{
		id: 'plural-nonprofit',
		q: 'nonprofit',
		scope: 'jobs',
		kind: 'plural-hyphen',
		top: ['sr-jo-015', 'sr-jo-016'],
		note: 'Title matches with and without the hyphen beat sector-only matches.'
	},
	{
		id: 'plural-non-profit',
		q: 'non-profit',
		scope: 'redpages',
		kind: 'plural-hyphen',
		top: ['sr-rp-021', 'sr-rp-022'],
		note: 'Hyphenated query finds "Nonprofit" name and service type.'
	},
	{
		id: 'plural-fisheries-technicians',
		q: 'fisheries technicians',
		scope: 'all',
		kind: 'plural-hyphen',
		first: 'sr-jo-011',
		note: 'Plural query finds singular title.'
	},
	// title-vs-body
	{
		id: 'body-salmon',
		q: 'salmon',
		scope: 'events',
		kind: 'title-vs-body',
		first: 'sr-ev-010',
		note: 'Title match beats newer events that mention salmon.'
	},
	{
		id: 'body-acorn',
		q: 'acorn',
		scope: 'redpages',
		kind: 'title-vs-body',
		first: 'sr-rp-001',
		note: 'Business name beats a newer description mention.'
	},
	{
		id: 'body-regalia',
		q: 'regalia',
		scope: 'all',
		kind: 'title-vs-body',
		first: 'sr-rp-012',
		note: 'Name match beats powwow descriptions and service types.'
	},
	{
		id: 'body-drought',
		q: 'drought',
		scope: 'toolbox',
		kind: 'title-vs-body',
		first: 'sr-tb-016',
		note: 'Title match beats newer body mentions.'
	}
];
