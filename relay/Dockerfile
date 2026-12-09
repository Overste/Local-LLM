# check=skip=InvalidDefaultArgInFrom
# ALPINE_IMAGE_TAG has no default here: the CLI sets it, in one place, and
# compose.yaml passes it on. The check skipped above asks for a default.
ARG ALPINE_IMAGE_TAG
FROM alpine:${ALPINE_IMAGE_TAG}

RUN apk add --no-cache socat

COPY entrypoint.sh /entrypoint.sh
RUN chmod 755 /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
