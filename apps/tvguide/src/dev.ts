// The desktop development entry: the same app, talking to a fake TV (mock.ts) instead of LG's services.
import { setTransport } from "@tvguide/tuner";
import { createMockTv } from "@tvguide/tuner/mock";

import { main } from "./main.ts";

setTransport(createMockTv());
main();
