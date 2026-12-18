# Employee and Admin workflow

Employee uses the existing REQUESTOR profile. Employees submit their own journeys, correct returned requests, check progress, view recorded tickets and request changes. No manager assignment is required.

Admin reviews the business purpose, employee details, policy and cost center. The admin signs a decision and sets the total spending limit in PHP and the baggage payer. Rejection requires a reason. The request owner cannot approve their own request.

## External agency

1. Open External bookings and copy the quotation request. Review it and send it manually from your work email. It contains itinerary details without contact information or budget.
2. Compare the agency quote with the approved limit before authorizing booking externally. Request a cheaper quote or return the trip to the employee for revision and a new decision.
3. Record the agency, confirmed flight details, PNR, ticket number and charges. The system accepts a single booking reference and ticket number per request. It records the first departure and last arrival in Philippine time.
4. Reconcile charges in Billing. No payment or email is sent by this app.

The system does not issue tickets, verify references with an airline, or reserve inventory. Historical records retain their original actor IDs. Existing MANAGER and TMC accounts have no travel workspace or travel data access. Earlier PENDING_APPROVAL requests return to Admin review. APPROVED_FOR_TMC is the internal name of the external booking queue.

## Release

Apply migrations in order through 202612180001_admin_only.sql and release the matching frontend. Older workflow documents describe earlier releases. To test without production data, run node supabase/tests/admin-only.mjs with PGlite installed or PGLITE_TEST_MODULE set to its module URL.
