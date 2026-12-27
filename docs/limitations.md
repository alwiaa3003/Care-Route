# Limitations and future scope

CareRoute is built to say what it does not know. This page collects the limits in one place, so the results are read for what they are.

## What the data cannot tell you

**Whether a facility really offers a service today.** Open Indian data rarely lists services.

- Only LaQshya certification is independent verification, and it covers just labour rooms and maternity operation theatres. Of 2,173 certification rows, 1,248 were matched to a mapped facility, 148 were ambiguous and 777 could not be matched. Ambiguous and unmatched rows are not guessed. Only 446 certificates were still valid on 27 December 2026, which leaves 163 facilities with a verified service.
- "Reported" means an OpenStreetMap tag or the facility's own name says so (for example "Maternity Home"). Nobody has checked it.
- "Expected" means national norms (IPHS 2022) say a public facility of that level should offer the service. It is not confirmation. Staffing shortfalls are large: on 31 March 2025, rural CHCs had 1,270 obstetrician-gynaecologists in position for 5,663 functioning CHCs (Health Dynamics of India 2024–25, Table 62), although the norm is at least one per CHC.
- Cervical and breast screening have almost no confirmed information (0 and 2 facilities). Access to them is therefore only assessed "including expected" services. The confirmed-only figure is withheld, not estimated.

**How complete the map is.** OpenStreetMap includes the 2019–21 import of government facility directories, plus volunteer mapping. Compared with the official counts in *Health Dynamics of India 2024–25* (as on 31 March 2025), CareRoute has mapped about 15% of sub-centres (25,826 of 176,021), 44% of PHCs (14,341 of 32,411), 56% of CHCs (3,659 of 6,492), 36% of sub-district hospitals (505 of 1,411) and 73% of district hospitals (590 of 804). A facility is counted at a level only when its level is known. States that use their own names are handled where an official source gives the level: CAG audit reports state that Maharashtra's rural hospitals and West Bengal's rural hospitals and block PHCs are CHCs, so 654 such facilities are classified as CHCs (Maharashtra CHC coverage 80%, West Bengal 95%). Other state-specific names, such as Tamil Nadu's government hospitals and Bihar's referral hospitals, are not yet mapped to a level, so coverage there is understated. Low coverage pushes areas towards "likely data gap" rather than "underserved", so the error is on the cautious side. A ratio over 100% for a state and level usually means facilities named differently from their official level. The official counts are state-reported and are compared at state level only, not by district.

**Facility details.**

| Detail | Share of facilities with it |
|---|---|
| Phone number | 6% (7,508) |
| Opening hours | 2.5% (3,028) |
| Stated ownership | 47% (the rest unknown) |

45,164 records come from the bulk government import and may sit some distance from the real building. Each facility page shows its own flags.

**Nothing about quality, capacity or cost.** CareRoute does not know a facility's beds, staff, equipment, waiting times, fees, scheme empanelment (for example PM-JAY) or whether it is currently functional. E2SFCA treats every facility as having the same capacity, because no open capacity data exists at national scale.

## What the travel model simplifies

- **Modelled, not measured.** Travel times come from the Malaria Atlas Project 2020 friction surface (nominal year 2019) at 1 km resolution. They show broad patterns, not a door-to-door journey. The [methodology](methodology.md#validation-against-road-routes) compares a sample with OSRM road routes.
- **"Motorised" assumes a vehicle is available.** Many women depend on others for transport, on shared vehicles or on 102/108 ambulances. Walking-only times are the other extreme; real journeys usually fall in between.
- **No traffic, seasons or timetables.** The model has no congestion, monsoon road closures, ferries or bus schedules. Islands appear as "none over land" when they have no facility of the kind needed.
- **Thresholds are choices.** The 60-minute benchmark (Weiss et al. 2020) and the 2-hour benchmark for emergency and obstetric care (Lancet Commission on Global Surgery) are published benchmarks, not clinical rules for any one woman.
- **Road routes in Explore** come from OSRM and assume free-flowing traffic, so real trips usually take longer. When routing is unavailable, the app shows a straight-line estimate and says so.

## What the population figures are

WorldPop 2020 constrained, UN-adjusted estimates are modelled from census and satellite data. They are not counts, and they predate the next census. Target groups are approximations: women aged 30–64 stand in for the screening age band of 30–65, because the data comes in 5-year bands.

## What the underserved-area detection is not

- It finds groups of populated land where many women live beyond the travel benchmark (population-weighted DBSCAN: 5 km radius, at least 5,000 women around a core cell). These parameters are documented choices. A different radius gives different areas.
- An area is called a **likely data gap** rather than underserved when most of its women would be within reach if expected services really exist. Low facility counts alone never mark an area as underserved.
- Areas are identified for motorised travel only. Walking-only areas would cover most of the country and would not help to prioritise.
- Outlines on the map are smoothed for display. All figures come from the 1 km cells.

## Product limits

- **Not medical advice, and not an emergency service.** The app tells people to call 112 or 108 in an emergency, and to confirm with a facility before travelling.
- English only. Light theme only.
- The background map's national-scale tiles are large (about 0.75–1.4 MB each at zoom 3), so the first view can be slow on mobile data. The data layers are small and appear before the background finishes.
- No accounts and no in-app corrections. Corrections are made in OpenStreetMap, which anyone can edit, and reach CareRoute at the next refresh.
- The public FOSSGIS routing server allows light use only (at most one request a second). Heavier use needs a self-hosted OSRM.

## Future scope

**Data**
- Load the Health Dynamics of India counts to assess mapping coverage, and raise confidence where coverage is high.
- Add more verification sources as they become machine-readable: NQAS, Kayakalp, MusQan, PM-JAY empanelment and state facility lists.
- Use the ABDM Health Facility Registry if CareRoute is approved as an integrator. It is not used today because access is restricted.
- Use facility capacity (beds, specialists) where published, to weight E2SFCA supply.
- Update population to the next census when gridded data is released.

**Travel**
- Self-hosted OSRM with time-of-day profiles, and isochrone maps in Explore.
- Public transport (GTFS where it exists), ferry routes for island districts, and seasonal road closures.
- Cross-check the access estimates against NFHS-5 district indicators, such as institutional delivery rates.

**Product**
- Hindi and other Indian languages, a dark theme, and an offline-capable mobile web app.
- An SMS or voice (IVR) channel for people without smartphones.
- A moderated, privacy-preserving way for health workers to confirm services, without collecting patient information.
- Scheduled data refreshes, with a change log of facilities and certifications.
