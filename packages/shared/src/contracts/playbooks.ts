import type { Vertical } from './job-facts';

// the angle a brief takes for a kind of customer, steering what it leads with and asks, and never a claim about the account
export interface Playbook {
  id: PlaybookId;
  label: string;
  priorities: readonly string[];
  // said to the answer writer as how to tie a recommendation to this customer
  angle: string;
  // a playbook not in the selling guide, written from its lists of application context and buying criteria until it is confirmed
  provisional?: boolean;
}

export type PlaybookId =
  'industrial' | 'oem' | 'contractor' | 'building-owner' | 'data-center' | 'food-and-beverage' | 'engineering' | 'government';

export const PLAYBOOKS: Readonly<Record<PlaybookId, Playbook>> = {
  industrial: {
    id: 'industrial',
    label: 'industrial facility',
    priorities: [
      'uptime',
      'maintenance',
      'safety',
      'energy',
      'automation',
      'controls',
      'drives',
      'power quality',
      'monitoring',
      'standardization',
    ],
    angle: 'Technical credibility counts. Tie the recommendation to production risk and total cost of ownership.',
  },
  oem: {
    id: 'oem',
    label: 'OEM or machine builder',
    priorities: [
      'engineering time',
      'component availability',
      'machine architecture',
      'repeatability',
      'BOM cost',
      'footprint',
      'integration',
      'safety',
      'support',
      'lifecycle',
    ],
    angle: 'Ask whether the machine is standardized or custom, and whether they export equipment.',
  },
  contractor: {
    id: 'contractor',
    label: 'commercial contractor',
    priorities: [
      'labor',
      'installation speed',
      'specification compliance',
      'project schedule',
      'change-order risk',
      'availability',
      'commissioning',
      'owner value',
    ],
    angle: 'Cross-sell around the project package, not the single item.',
  },
  'building-owner': {
    id: 'building-owner',
    label: 'commercial building owner',
    priorities: [
      'operating cost',
      'energy',
      'occupant experience',
      'maintenance',
      'code compliance',
      'retrofit disruption',
      'sustainability targets',
      'payback',
    ],
    angle: 'Lead with what it saves to run the building and how fast it pays back.',
  },
  'data-center': {
    id: 'data-center',
    label: 'data center',
    priorities: [
      'uptime',
      'redundancy',
      'power distribution',
      'monitoring',
      'thermal management',
      'scalability',
      'commissioning',
      'safety',
      'lifecycle support',
    ],
    angle: 'Requirements can be mission critical, so make no technical claim without a source.',
  },
  'food-and-beverage': {
    id: 'food-and-beverage',
    label: 'food and beverage',
    priorities: [
      'washdown and environmental ratings',
      'sanitation',
      'reliability',
      'downtime',
      'traceability',
      'safety',
      'controls',
      'compliance',
    ],
    angle: 'Check ratings and certifications before recommending specific equipment.',
  },
  engineering: {
    id: 'engineering',
    label: 'engineering firm',
    priorities: [
      'specification',
      'standards',
      'interoperability',
      'documentation',
      'lifecycle and migration path',
      'availability and support',
    ],
    angle: 'They specify more than they buy, so make the product easy to write into a specification and back it with documents.',
    provisional: true,
  },
  government: {
    id: 'government',
    label: 'government',
    priorities: ['compliance', 'specification', 'lifecycle cost', 'availability and support', 'safety', 'energy'],
    angle: 'Build the case on total installed cost over the life of the asset and on meeting the specification.',
    provisional: true,
  },
};

// the customer types in cust_grp_1 as their data spells them, lower-cased; Branch is an internal account and gets no playbook
const BY_TYPE: Readonly<Record<string, PlaybookId>> = {
  industrial: 'industrial',
  'assembly plant': 'industrial',
  mro: 'industrial',
  oem: 'oem',
  products: 'oem',
  contractor: 'contractor',
  installer: 'contractor',
  retrofitter: 'contractor',
  developer: 'building-owner',
  engineering: 'engineering',
  government: 'government',
};

// the building the rep says the job is in wins over the account's own type, since the angle is about the job; a building with no playbook yet leaves the type
const BY_VERTICAL: Partial<Record<Vertical, PlaybookId>> = {
  'data center': 'data-center',
  'food and beverage': 'food-and-beverage',
  'commercial office': 'building-owner',
};

export function playbookFor(customerType: string | null | undefined, vertical?: Vertical | null): Playbook | null {
  const fromVertical = vertical ? BY_VERTICAL[vertical] : undefined;
  if (fromVertical) return PLAYBOOKS[fromVertical];
  // their type field can read "type-subtype", where the head names the type
  const fromType = BY_KEY.get(typeKey(customerType)) ?? BY_KEY.get(typeKey(String(customerType ?? '').split('-')[0]));
  return fromType ? PLAYBOOKS[fromType] : null;
}

// a type typed twice into their data reads alike whatever its spacing, case or a doubled letter, as "Asssembly  Plant" does
function typeKey(type: string | null | undefined): string {
  return String(type ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([a-z])\1+/g, '$1');
}

const BY_KEY = new Map(Object.entries(BY_TYPE).map(([type, id]) => [typeKey(type), id]));
