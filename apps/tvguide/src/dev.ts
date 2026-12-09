// The desktop development entry: the same app, talking to a fake TV (mock.ts) instead of LG's services.
import { setTransport } from '@tvguide/tuner';
import { main } from './main.ts';
import { createMockTv } from '@tvguide/tuner/mock';

setTransport(createMockTv());
main();
