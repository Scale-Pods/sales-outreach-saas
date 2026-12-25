"use client";

import { useMemo, useState } from "react";
import { Button, Select, Toggle } from "@/components/saas/ui";
import { Hint } from "@/components/whatsapp/hint";
import { DayPicker, HourRange } from "@/components/whatsapp/step-timing";
import { hoursText, validHours } from "@/components/whatsapp/schedule-text";
import { COUNTRY_LIMITS, ISO_COUNTRIES, countryName, hoursFor, type CampaignSchedule, type Hours } from "@/lib/whatsapp/country-hours";

export type CountryCount = { country: string | null; count: number };

/** Sending on each lead's own clock, and the hours each country gets. */
export function CountryHours({
    schedule,
    campaign,
    countries,
    locked,
    onChange,
}: {
    schedule: CampaignSchedule;
    campaign: { send_days: string[]; send_window_start: string; send_window_end: string };
    /** where the leads being looked at are */
    countries: CountryCount[];
    locked: boolean;
    onChange: (s: CampaignSchedule) => void;
}) {
    const [open, setOpen] = useState<string | null>(null);
    const rows = useMemo(() => {
        const known = countries.filter((c): c is { country: string; count: number } => Boolean(c.country));
        return [...known, ...Object.keys(schedule.countries).filter((iso) => !known.some((k) => k.country === iso)).map((country) => ({ country, count: 0 }))];
    }, [countries, schedule.countries]);
    const unknown = countries.find((c) => !c.country)?.count ?? 0;
    const others = useMemo(() => ISO_COUNTRIES.filter((iso) => !rows.some((r) => r.country === iso)).map((iso) => ({ value: iso, label: countryName(iso) })).sort((a, b) => a.label.localeCompare(b.label)), [rows]);
    const setHours = (iso: string, h: Hours | null) => {
        const { [iso]: _old, ...rest } = schedule.countries;
        onChange({ ...schedule, countries: h ? { ...rest, [iso]: h } : rest });
    };
    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-0.5 text-[13px] font-semibold text-fg">
                    Use each lead&apos;s local time
                    <Hint label="local time">10 AM means 10 AM where the lead is. We read it from their country, city or phone number.</Hint>
                </span>
                <Toggle checked={schedule.lead_time} label="Use each lead's local time" onChange={(v) => !locked && onChange({ ...schedule, lead_time: v })} />
            </div>
            {schedule.lead_time && (
                <div className="space-y-2 animate-in fade-in-0 duration-150">
                    <p className="text-[13px] font-semibold text-fg">Hours by country</p>
                    {rows.length === 0 && <p className="text-[12.5px] text-fg-3">Your leads&apos; countries show here once you add leads.</p>}
                    {rows.map(({ country, count }) => {
                        const { from, ...hours } = hoursFor(schedule, campaign, country);
                        const isOpen = open === country;
                        const bad = !validHours(hours);
                        return (
                            <div key={country} className="glass-inset rounded-xl px-3 py-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="truncate text-[13px] font-medium text-fg">
                                            {countryName(country)}
                                            {count > 0 && <span className="ml-1.5 text-[11.5px] font-normal text-fg-3">{count === 1 ? "1 lead" : `${count} leads`}</span>}
                                        </p>
                                        <p className={bad ? "text-[12px] text-danger" : "text-[12px] text-fg-3"}>{bad ? "Pick a day and two different times" : hoursText(hours)}</p>
                                    </div>
                                    <Button size="sm" variant="ghost" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : country)}>
                                        {isOpen ? "Done" : "Change"}
                                    </Button>
                                </div>
                                {!isOpen && from === "country" && COUNTRY_LIMITS[country] && <p className="mt-1 text-[11.5px] text-fg-3">{COUNTRY_LIMITS[country].why}.</p>}
                                {isOpen && (
                                    <div className="mt-3 space-y-3 animate-in fade-in-0 slide-in-from-top-1 duration-150">
                                        <HourRange start={hours.start} end={hours.end} disabled={locked} onChange={(p) => setHours(country, { ...hours, ...p })} />
                                        <DayPicker days={hours.days} label={`Days for ${countryName(country)}`} disabled={locked} onChange={(days) => setHours(country, { ...hours, days })} />
                                        {COUNTRY_LIMITS[country] && <p className="text-[11.5px] text-fg-3">{COUNTRY_LIMITS[country].why}. Check the rules that apply to you.</p>}
                                        {from === "yours" && (
                                            <Button size="sm" variant="ghost" disabled={locked} onClick={() => (setHours(country, null), count || setOpen(null))}>
                                                {count ? "Back to the campaign's hours" : "Remove"}
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                    {unknown > 0 && <p className="text-[12px] text-fg-3">{unknown === 1 ? "1 lead has" : `${unknown} leads have`} no known country, so the campaign&apos;s own time zone is used.</p>}
                    <Select
                        value=""
                        disabled={locked}
                        onChange={(e) => {
                            const iso: string = e.target.value;
                            if (!iso) return;
                            const { from: _from, ...hours } = hoursFor(schedule, campaign, iso);
                            setHours(iso, hours);
                            setOpen(iso);
                        }}
                        options={[{ value: "", label: "Set hours for another country" }, ...others]}
                        aria-label="Set hours for another country"
                    />
                    <p className="text-[11.5px] text-fg-3">Suggested limits are a starting point, not legal advice.</p>
                </div>
            )}
        </div>
    );
}
