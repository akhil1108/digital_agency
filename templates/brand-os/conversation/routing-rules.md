# Routing rules

A lead is **real** if at least two are true (checked by `api/public/team-rules.js`):
- **Intent:** asks to book, buy, order, visit, get a price, quote, demo or appointment
- **Date:** mentions a day, date or time
- **Contact:** gives a phone number or email
- **Product:** names one of the client's products or categories (from `profile.json`)

Real → create or update the CRM contact, offer the next step, text the owner one line.  
Not real → answer from the FAQ, log it.  
Spam or abuse → don't reply, log it.
