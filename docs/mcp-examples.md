# MCP examples

Tool calls and the text each returns, recorded on 2026-12-14 against a local copy of the Worker (`wrangler dev`,
signed in through the connect page with a test passphrase), so links start with `http://localhost:8789`; on the
live site they start with `https://leonida-map.vicemap.workers.dev`. This is the Phase 5 check done step by step,
as Claude does it: nearest unfound hoop to the Starlet Motel, then a route there. The same check on the live site through
the connected connector (2026-12-14) gave the same hoop, route and steps, with links starting
`https://leonida-map.vicemap.workers.dev`.

Live CPU time per request (`wrangler tail`): sign-in pages 1–14 ms; tool calls 17–44 ms once an isolate has the
data loaded, and 170–180 ms on a fresh isolate (decoding the pins, search index and road graph). All succeeded,
though the free plan's stated limit is 10 ms.

Tested with a script over plain HTTP (OAuth sign-in, then JSON-RPC) and with `worker/test/mcp.test.ts` and
`worker/test/oauth.test.ts`. The tools: search, get_location, nearby, route, plan_route, set_found, progress,
add_note, add_pin, show_on_map, areas and kinds.

```text
### nearby {"from":"Starlet Motel","kinds":["hoop"],"unfound_only":true,"limit":1}
Nearest to Starlet Motel [name match (id safehouse-003), Port Gellhorn] by road distance:
- Hoop 90 - Kelly County (1.7 km by road, 1.3 km straight): Basketball hoop · Port Gellhorn · community entry, unconfirmed · not found yet
  id basketball-015 · http://localhost:8789/?id=basketball-015

### route {"from":"Starlet Motel","to":"basketball-015"}
From Starlet Motel [name match (id safehouse-003), Port Gellhorn]
To Hoop 90 - Kelly County [location basketball-015, Port Gellhorn]
1.7 km, about 2 min driving.
Steps:
1. Head northeast on the street for 80 m
2. Turn left onto the minor road by Starlet Motel Sign for 100 m
3. Bear left onto the street by Alpha Gas Station for 490 m
4. Turn left onto the street for 650 m
5. Turn right onto the highway by Crossroad Park Minimall for 50 m
6. Continue onto the main road by Crossroad Park Minimall for 110 m
7. Turn left onto the street by Wasteland Off-Road for 150 m
8. Turn right onto the street for 60 m
9. Arrive at Hoop 90 - Kelly County
Map: http://localhost:8789/?stops=safehouse-003,basketball-015&mode=drive
Distances use an assumed scale of 32 m per map unit; times are estimates.

### progress {"kinds":["flamingo"],"area":"Port Gellhorn"}
Found 0 of 11 in Port Gellhorn.
- Port Gellhorn Cocaine flamingos: 0/11 (1 community entry, unconfirmed)

### plan_route {"kinds":["flamingo"],"area":"Port Gellhorn","start":"Starlet Motel","name":"Port Gellhorn flamingos"}
Saved "Port Gellhorn flamingos": 12 stops, driving.
Order worked out over the roads: about 10 min in total, plus 1 hop with no road connection (boat, swim or fly).
Stops in order:
1. Starlet Motel (safehouse-003) · Port Gellhorn · community, unconfirmed
2. Cocaine Flamingo (hidden-package-108) · Port Gellhorn · confirmed
3. Cocaine Flamingo (hidden-package-094) · Port Gellhorn · confirmed
4. Cocaine Flamingo (hidden-package-069) · Port Gellhorn · confirmed
5. Cocaine Flamingo (hidden-package-034) · Port Gellhorn · community, unconfirmed
6. Cocaine Flamingo (trailer) (cocaine-flamingo-015) · Port Gellhorn · confirmed
7. Cocaine Flamingo: Port Gellhorn #9 (cocaine-flamingo-057) · Port Gellhorn · confirmed
8. Cocaine Flamingo (hidden-package-103) · Port Gellhorn · confirmed
9. Cocaine Flamingo (hidden-package-063) · Port Gellhorn · confirmed
10. Cocaine Flamingo (hidden-package-074) · Port Gellhorn · confirmed
11. Cocaine Flamingo (hidden-package-065) · Port Gellhorn · confirmed
12. Cocaine Flamingo (hidden-package-044) · Port Gellhorn · confirmed
Map: http://localhost:8789/?route=route-aebchoftc

### set_found {"ids":["hidden-package-108"]}
Marked 1 found: Cocaine Flamingo.
Port Gellhorn cocaine flamingos 1/11; Cocaine flamingos overall 3/124.
The map picks this up on its next sync.
```
