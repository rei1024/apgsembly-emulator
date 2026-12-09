// @ts-check

import {
    Command,
    commandWithLineNumber,
    INITIAL_STATE_NAME,
} from "../Command.js";

/**
 * 次の状態が初期状態でないか検査する
 * エラーメッセージを返却する
 * @param {Command} command
 * @returns {string | undefined}
 */
export const validateNextStateIsNotINITIALCommand = (command) => {
    if (command.nextState === INITIAL_STATE_NAME) {
        return `Cannot return to the INITIAL state in ${commandWithLineNumber(command)}`;
    }
    return undefined;
};
