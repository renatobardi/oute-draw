import { cloud } from "./cloud.ts";
import { gate } from "./gate.ts";
import type { Piece } from "./geometry.ts";
import { queue } from "./queue.ts";
import { rack } from "./rack.ts";
import { screen } from "./screen.ts";
import { server } from "./server.ts";
import { shield } from "./shield.ts";
import { silo } from "./silo.ts";

/** Kit de arquitetura. Os kits seguintes (#452 a #454) trazem a lista deles num arquivo ao lado, sem mexer neste. */
export const ARCHITECTURE: readonly Piece[] = [server, rack, gate, queue, silo, cloud, screen, shield];
