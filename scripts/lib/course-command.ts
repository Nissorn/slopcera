// The standalone build (scripts/build-agent-tool.ts) defines this, so its messages name the command a user typed.
declare const __COURSE_COMMAND__: string | undefined;

export const COURSE_COMMAND = typeof __COURSE_COMMAND__ === 'string' ? __COURSE_COMMAND__ : 'npm run course --';
