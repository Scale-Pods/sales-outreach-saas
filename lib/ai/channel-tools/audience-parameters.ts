/** How the assistant says who a proposal is for. No server code: the plugins read it when they load. */
export const AUDIENCE_PARAMETERS = {
  type: 'object',
  description: 'Who it is for. Give exactly one of these.',
  properties: {
    lead_list: { type: 'string', description: 'Name or id of a lead list (see list_lead_lists)' },
    campaign: { type: 'string', description: 'Name or id of an existing campaign whose leads to reuse' },
    search: { type: 'string', description: 'Name, company, email or part of a phone number' },
    lead_ids: { type: 'array', items: { type: 'string' }, description: 'Lead ids from find_people' },
    all: { type: 'boolean', description: 'Every lead. Only when the person asked for all their leads.' },
  },
};
