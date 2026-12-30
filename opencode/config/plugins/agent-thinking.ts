// Lets each agent think as long as its value in harness.reasoningEffort of the config says, such as
// long for plan and not at all for build. OpenCode has one value per model, not per agent, so this
// changes the request just before it goes to the model. An agent without a value here keeps the
// one of model.reasoningEffort.

import { Plugin } from "@opencode/plugin";

// The CLI sets it in compose.yaml, such as {"plan":"high","build":"none"}.
function readEffortByAgent(): Map<string, string> {
    const setting = process.env.LOCAL_LLM_AGENT_THINKING ?? "{}";
    return new Map(Object.entries(JSON.parse(setting) as Record<string, string>));
}

export default Plugin.define({
    id: "agent-thinking",
    async setup(ctx) {
        const effortByAgent = readEffortByAgent();
        if (effortByAgent.size === 0) {
            return;
        }
        await ctx.session.hook("http.request", async (event) => {
            const effort = effortByAgent.get(event.agent);
            if (effort === undefined) {
                return;
            }
            const body = await event.request.clone().json();
            body.reasoning_effort = effort;
            event.request = new Request(event.request, { body: JSON.stringify(body) });
        });
    },
});
