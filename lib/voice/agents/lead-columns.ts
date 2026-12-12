/**
 * The lead details each template needs: [variable, label in the script, example for the Excel file].
 * They are written into the template's prompt, so the agent uses them on the call and the campaign's
 * Excel template gets one column per variable.
 */
export type LeadColumn = [key: string, label: string, sample: string];

export const TEMPLATE_COLUMNS: Record<string, LeadColumn[]> = {
    sdr: [["company", "Their company", "Acme Inc"], ["job_title", "Their job title", "Head of Sales"], ["email", "Their email", "jane@acme.com"], ["lead_source", "Where the lead came from", "Website demo form"]],
    appointment: [["enquiry_topic", "What they asked about", "Pricing for a team plan"], ["enquiry_date", "When they enquired", "5 January"], ["email", "Their email", "jane@example.com"]],
    reactivation: [["previous_interest", "What they were interested in", "Annual plan"], ["last_contact_date", "Last time we spoke", "March"]],
    hinglish: [["city", "Their city", "Pune"], ["product_interest", "Product they showed interest in", "Billing software"]],
    re_buyer: [["property_name", "Property they enquired about", "Green Heights, Tower B"], ["location", "Preferred location", "Baner, Pune"], ["budget", "Budget", "80 lakh"], ["property_type", "Property type", "2 BHK"]],
    re_seller: [["property_address", "Their property", "12 Park Street, Flat 4"], ["property_type", "Property type", "3 BHK apartment"], ["expected_price", "Price they expect", "1.2 crore"]],
    re_rental: [["property_name", "Property they enquired about", "Lakeview Residency"], ["location", "Location", "Indiranagar"], ["monthly_rent", "Monthly rent", "35,000"], ["move_in_date", "Wanted move-in date", "1 February"]],
    recruit_screen: [["role_applied", "Role applied for", "Sales Executive"], ["job_location", "Job location", "Mumbai"], ["email", "Their email", "jane@example.com"]],
    recruit_outreach: [["role_offered", "Role we are hiring for", "Senior Developer"], ["current_company", "Where they work now", "Acme Inc"], ["job_title", "Their current title", "Developer"], ["job_location", "Job location", "Bengaluru (hybrid)"]],
    interview_confirm: [["role_applied", "Role", "Sales Executive"], ["interview_time", "Interview time", "Tuesday 14 January at 11 am"], ["interviewer_name", "Interviewer", "Priya Shah"], ["interview_mode", "Mode or venue", "Google Meet"]],
    clinic_reminder: [["appointment_time", "Appointment", "Tuesday 14 January at 4 pm"], ["doctor_name", "Doctor", "Dr. Mehta"], ["clinic_location", "Clinic", "Bandra branch"]],
    home_services: [["service_type", "Service they asked about", "Rooftop solar"], ["property_address", "Property address", "12 Park Street"], ["monthly_bill", "Average monthly electricity bill", "6,000"]],
    payment_reminder: [["amount_due", "Amount due", "4,500 rupees"], ["due_date", "Due date", "15 January"], ["invoice_number", "Invoice or account number", "INV-1042"]],
    insurance: [["policy_type", "Policy type", "Car insurance"], ["policy_number", "Policy number", "POL-88213"], ["renewal_date", "Renewal date", "20 January"], ["premium_amount", "Current premium", "12,400 rupees"]],
    loan: [["loan_type", "Loan type", "Home loan"], ["loan_amount", "Amount asked for", "40 lakh"], ["city", "Their city", "Hyderabad"]],
    admissions: [["course_name", "Course they asked about", "BBA"], ["intake", "Intake", "July 2027"], ["campus", "Campus or mode", "Pune campus"]],
    auto: [["car_model", "Model they are interested in", "Hyundai Creta"], ["showroom_location", "Nearest showroom", "Andheri West"], ["enquiry_date", "When they enquired", "5 January"]],
    cod_confirm: [["order_id", "Order number", "ORD-55021"], ["product_name", "Product", "Wireless earbuds"], ["amount_due", "Amount to pay on delivery", "1,299 rupees"], ["delivery_address", "Delivery address", "12 Park Street, Mumbai 400001"]],
    nps: [["product_name", "What they bought or used", "Annual plan"], ["purchase_date", "When", "December"]],
};

export const SAMPLE_VALUES: Record<string, string> = Object.fromEntries(Object.values(TEMPLATE_COLUMNS).flat().map(([key, , sample]) => [key, sample]));

/** The prompt section that hands those details to the agent. */
export function leadDetailsSection(templateId: string): string {
    const cols = TEMPLATE_COLUMNS[templateId];
    if (!cols) return "";
    return `\n\n# About this lead (from your records)\n${cols.map(([key, label]) => `- ${label}: {{${key}}}`).join("\n")}\nUse these naturally when they help. If one is blank, do not mention it and do not guess.`;
}
