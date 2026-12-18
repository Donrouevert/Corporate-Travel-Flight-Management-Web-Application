# Employee and Admin workflow

Employee uses the existing REQUESTOR profile. Employees submit their own journeys, correct returned requests, check progress, view recorded tickets and request changes. No manager assignment is required.

Admin reviews the business purpose, employee details, policy and cost center. The admin signs a decision and sets the total spending limit in PHP and the baggage payer. Rejection requires a reason. The request owner cannot approve their own request.

## External agency

1. Open External bookings and copy the quotation request. Review it and send it manually from your work email. It contains itinerary details without contact information or budget.
2. Compare the agency quote with the approved limit before authorizing booking externally. Request a cheaper quote or return the trip to the employee for revision and a new decision.
3. After agreeing on the fare, create a link and copy it before leaving the page. On the production site, select Connect Gmail and grant send permission in the Google window. Enter and confirm the agency email address before choosing Send to TMC. Email link to TMC opens a manual draft as a fallback. Disconnect Gmail removes the saved refresh token. Use Google Account settings to revoke consent. The link grants access without sign-in for 48 hours or one submission. Revoke it if misdirected.
4. The agency submits one booking reference and ticket number, the itinerary, charges and two PDF files up to 2 MiB each. Only the first departure and last arrival are recorded. A successful submission closes the link.
5. New submissions appear automatically in the Admin activity feed and open review panel. A foreground check every 30 seconds backs up realtime updates. Download and check both PDFs, verify the itinerary and charges against the agency confirmation, and confirm the booking. To replace an incorrect submission, discard it and create a fresh link. Only the verified ticket is downloadable by the employee. The invoice remains Admin-only. Documents are stored in a private Supabase PostgreSQL table. PDF format checks do not scan for malware.
6. Reconcile charges in Billing. No payment or email is sent by this app.

The system does not issue tickets, verify references with an airline, or reserve inventory. Historical records retain their original actor IDs. Existing MANAGER and TMC accounts have no travel workspace or travel data access. Earlier PENDING_APPROVAL requests return to Admin review. APPROVED_FOR_TMC is the internal name of the external booking queue.

## Release

Apply migrations in order through 202612190002_gmail.sql and release the matching frontend. Older workflow documents describe earlier releases. To test without production data, run node supabase/tests/agency.mjs with PGlite installed or PGLITE_TEST_MODULE set to its module URL.
