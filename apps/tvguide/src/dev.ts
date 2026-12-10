import { setTransport } from "@tvguide/tuner";
import { createMockTv } from "@tvguide/tuner/mock";

import { main } from "./main.ts";

setTransport(createMockTv());
main();
