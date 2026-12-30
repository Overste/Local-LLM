export const TOOL_NAME = "local-llm";
export const TOOL_VERSION = "0.5.0";
// The GitHub repository that publishes the releases.
export const RELEASES_REPOSITORY = "Overste/Local-LLM";
export const OPENCODE_VERSION = "2.6.7";
// Each image is pinned by its digest: a tag such as 22-trixie-slim moves to a new build, and
// whoever controls the tag can put anything behind it. With "tag@digest" Docker takes the digest
// and ignores the tag, which only says what the image is. The digest is that of the index, which
// holds the image for each platform, such as amd64 and arm64. To update one, change the tag if
// needed, and take the "Digest:" line of: docker buildx imagetools inspect <image>:<tag>
export const NGINX_IMAGE_TAG = "1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce";
export const ALPINE_IMAGE_TAG = "3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f";
export const NODE_IMAGE_TAG = "22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298";
export const DEFAULT_OLLAMA_PORT = 11434;
export const DEFAULT_OPENAI_COMPATIBLE_PORT = 1234;
export const DEFAULT_CONTEXT_TOKENS = 32768;
// For a new config. Long enough to read an answer or try the code, without loading the model again.
export const DEFAULT_KEEP_ALIVE_MINUTES = 30;
export const CONTAINER_PROJECTS_DIR_ON_WINDOWS = "/projects";
export const PROFILE_VARIABLE = "LOCAL_LLM_PROFILE";
export const CONFIG_OVERRIDE_VARIABLE = "LOCAL_LLM_CONFIG_OVERRIDE";
// Names one folder that holds the config, the data and the projects of this tool.
export const HOME_VARIABLE = "LOCAL_LLM_HOME";
