// The channels a client can use. TikTok is not available in India, so it is never one.
export const CHANNELS = [
  { id: 'instagram', label: 'Instagram' }, { id: 'facebook', label: 'Facebook' }, { id: 'threads', label: 'Threads' },
  { id: 'whatsapp', label: 'WhatsApp Business' }, { id: 'youtube', label: 'YouTube' }, { id: 'linkedin', label: 'LinkedIn' },
  { id: 'x', label: 'X (Twitter)' }, { id: 'pinterest', label: 'Pinterest' }, { id: 'sharechat', label: 'ShareChat' }, { id: 'moj', label: 'Moj' },
  { id: 'google-business-profile', label: 'Google Business Profile' }, { id: 'google-search', label: 'Google Search (SEO)' },
  { id: 'website-blog', label: 'Website / blog' }, { id: 'email', label: 'Email' }, { id: 'meta-ads', label: 'Meta ads' }, { id: 'google-ads', label: 'Google ads' },
];
export const CHANNEL_IDS = CHANNELS.map(c => c.id);
