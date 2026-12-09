# check=skip=InvalidDefaultArgInFrom
# ALPINE_IMAGE_TAG has no default here: the CLI sets it, in one place, and
# compose.yaml passes it on. The check skipped above asks for a default.
# Docker keeps the layer of "apk add" from the first build, so only a changed
# tag brings the security fixes of the SSH client. The relay uses the same tag.
ARG ALPINE_IMAGE_TAG
FROM alpine:${ALPINE_IMAGE_TAG}

RUN apk add --no-cache openssh-client

COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
