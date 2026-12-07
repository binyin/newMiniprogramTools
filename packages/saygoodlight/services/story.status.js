"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StatusLogger = exports.PlayStatus = exports.TtsStatus = exports.StoryStatus = exports.AsrStatus = void 0;
var AsrStatus;
(function (AsrStatus) {
    AsrStatus["Init"] = "init";
    AsrStatus["Start"] = "asr_start";
    AsrStatus["ChunkUpload"] = "asr_chunk_upload";
    AsrStatus["ChunkText"] = "asr_chunk_text";
    AsrStatus["Complete"] = "asr_complete";
})(AsrStatus || (exports.AsrStatus = AsrStatus = {}));
var StoryStatus;
(function (StoryStatus) {
    StoryStatus["Start"] = "story_start";
    StoryStatus["Paragraph"] = "story_paragraph";
    StoryStatus["Complete"] = "story_complete";
})(StoryStatus || (exports.StoryStatus = StoryStatus = {}));
var TtsStatus;
(function (TtsStatus) {
    TtsStatus["Paragraph"] = "tts_paragraph";
    TtsStatus["Complete"] = "tts_complete";
})(TtsStatus || (exports.TtsStatus = TtsStatus = {}));
var PlayStatus;
(function (PlayStatus) {
    PlayStatus["WaitingTts"] = "play_waiting_tts";
    PlayStatus["StartPlaying"] = "play_start";
    PlayStatus["Paragraph"] = "play_paragraph";
    PlayStatus["WaitingData"] = "play_waiting_data";
    PlayStatus["Complete"] = "play_complete";
})(PlayStatus || (exports.PlayStatus = PlayStatus = {}));
class StatusLogger {
    static setSessionId(id) {
        this.sessionId = id;
    }
    static getSessionId() {
        if (!this.sessionId) {
            this.sessionId = Math.random().toString(36).substring(2, 10);
        }
        return this.sessionId;
    }
    static log(fromState, toState, trigger, extra) {
        const sid = this.getSessionId();
        const ts = Date.now();
        console.log(`[STATUS] ${sid}|${fromState}->${toState}|${trigger}${extra ? `|${extra}` : ''}|${ts}`);
    }
    static asr(fromState, toState, trigger, extra) {
        this.log(fromState, toState, trigger, extra);
    }
    static story(fromState, toState, trigger, index, total) {
        const extra = index !== undefined ? `${index}/${total || '?'}` : undefined;
        this.log(fromState, toState, trigger, extra);
    }
    static tts(fromState, toState, trigger, index, total) {
        const extra = index !== undefined ? `${index}/${total || '?'}` : undefined;
        this.log(fromState, toState, trigger, extra);
    }
    static play(fromState, toState, trigger, index, total, extra) {
        const idxStr = index !== undefined ? `${index}/${total || '?'}` : '';
        this.log(fromState, toState, trigger, idxStr ? idxStr + (extra ? `,${extra}` : '') : extra);
    }
}
exports.StatusLogger = StatusLogger;
StatusLogger.sessionId = '';
