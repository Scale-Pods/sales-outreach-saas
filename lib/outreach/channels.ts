/** Which channels a workspace uses (setting "channels.enabled"). Turning one off hides its pages; it stops nothing. */
export const CHANNELS_KEY = "channels.enabled";
export type EnabledChannels = { voice: boolean; email: boolean; whatsapp: boolean };
export const ALL_CHANNELS: EnabledChannels = { voice: true, email: true, whatsapp: true };
