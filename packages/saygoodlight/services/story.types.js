"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MakeStoryStatus = void 0;
var MakeStoryStatus;
(function (MakeStoryStatus) {
    MakeStoryStatus["Idle"] = "idle";
    MakeStoryStatus["Recording"] = "recording";
    MakeStoryStatus["Generating"] = "generating";
    MakeStoryStatus["Playing"] = "playing";
    MakeStoryStatus["Paused"] = "paused";
    MakeStoryStatus["Complete"] = "complete";
    MakeStoryStatus["Error"] = "error";
})(MakeStoryStatus || (exports.MakeStoryStatus = MakeStoryStatus = {}));
