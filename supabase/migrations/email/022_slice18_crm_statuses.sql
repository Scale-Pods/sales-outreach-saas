-- Slice 18: Ensure campaign_leads.crm_status CHECK constraint allows all 10 CRM statuses
ALTER TABLE public.campaign_leads
  DROP CONSTRAINT IF EXISTS campaign_leads_crm_status_check;

ALTER TABLE public.campaign_leads
  ADD CONSTRAINT campaign_leads_crm_status_check
  CHECK (
    crm_status = ANY (
      ARRAY[
        'lead'::text,
        'interested'::text,
        'meeting_booked'::text,
        'meeting_completed'::text,
        'won'::text,
        'out_of_office'::text,
        'wrong_person'::text,
        'not_interested'::text,
        'unsubscribe'::text,
        'lost'::text
      ]
    )
  );
