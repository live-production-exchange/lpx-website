---
title: Subscriptions
full_title: Live Production Exchange (LPX) Subscriptions RFC
description: Propose a subscription model for media delivery in LPX
doc_type: RFC
maturity: Draft
draft_version: "00"
status: Draft for discussion
purpose: Propose a subscription model for media delivery in LPX
feedback_requested: use cases, requirements, API shape, security, lifecycle, and operational concerns
github_issue: 16
weight: 20
---
The purpose of Live Production Exchange (LPX) is to enable organisations to exchange live media over the internet using standard streaming or near-live protocols (e.g. SRT, HLS, and TAMS).

The LPX schema and associated APIs enable an organisation to advertise metadata about an event and its associated coverage.  

The current standard does not include a formal specification for how LPX supports the connection from a producer's encoder to a consumer's decoder or the transmission of media over that connection. Nor does it include a specification or guidance on how updates to an event's metadata, timings, or status should be communicated between producers and consumers.

This document should be considered a request for comments (RFC). This RFC discusses media subscriptions and references metadata exchange, but only proposes requirements for media subscriptions. Metadata exchange will be specified separately.  

We are looking for feedback on technical and business requirements that can inform the design of the media subscription specification in LPX.

## Problem Statement

LPX enables partners to move away from the established use of a fixed number of video circuits for media acquisition. Fixed circuits can be replaced by commodity or cloud infrastructure, with media transmitted using internet-native protocols rather than SDI.

Organisations could continue to use fixed, always-on encoders and decoders to transmit over the internet, but this is an inefficient use of resources. Encoders and decoders should be provisioned and connected more elastically and dynamically. A hardware SRT decoder could be connected to and disconnected from 10 different origin encoders over the course of a day. A decoder provisioned in the cloud could exist only for the duration of the event.

Current processes rely on fixed circuits between producers and consumers. The LPX specification needs to be extended beyond the exchange of descriptive and scheduling metadata to provide mechanisms for describing how authorisation, subscriptions, and connections should be configured between producers and consumers. The specification also needs to ensure that producing and consuming systems remain loosely coupled.

## Goals
- Support automated setup of media connections.
- Support both fixed and elastically provisioned infrastructure.
- Allow producer and consumer systems to remain loosely coupled.
- Support multiple delivery modes without making the subscription model protocol-specific.

## Out of scope

- Metadata-update pub/sub; this will be addressed in a separate RFC.
- Definition of a specific cloud orchestration platform.
- Replacement of the underlying media delivery protocols.

## Subscriptions

In this RFC, a subscription is a time-bounded relationship in which a consumer requests access to a producer’s media streams. A subscription has an owning consumer, a target event or coverage item, a delivery mode, connection details, an authorisation context, a lifecycle, and a status.

### The Challenge

How should LPX support automated (full or partial) provisioning or assignment of hardware and the connection of a producer's transmitter with a consumer's receiver?

A simple subscription lifecycle looks like:

1. Consumer requests a subscription.
2. Producer accepts, rejects, or marks it pending.
3. Connection details are exchanged.
4. Media connection becomes active.
5. Media ends or the subscription is cancelled.
6. Resources are released and the subscription is completed or expired.

### The Reuters GraphQL API

The Reuters GraphQL API is included in this document because it is the only concrete LPX API implementation that we are aware of. The simplified flow looks like this:

(1) The consumer knows the ID of the event that it wants to receive. The consumer provisions a listener.
(2) The consumer makes a liveEventSubscribe request to the Reuters API, providing the listener URL and connection parameters.
(3) The producer returns a subscription ID and then (4) provisions a caller that connects to the consumer's listener.

```mermaid

sequenceDiagram 
    autonumber
	participant Consumer
    participant Producer
    Consumer ->> Consumer: Provision Listener
    Consumer ->> Producer: GraphQL mutation<br/> /liveEventSubscribe
    Producer -->> Consumer: SubscriptionId
    Producer -->> Consumer: Connect to SRT/RTMP Listener

```
The following payload requests that the rtmp:29.97:4096 rendition for event 1c104b45-6b07-41ee-8e78-d3793a9172a4 be routed to an RTMP receiver at rtmps://example.com:443/rtmp/FB-1561648428024292-0-AbzMquS2JFKB6k1L.

```graphql
mutation MyMutation {
    liveEventSubscribe(
    eventId: "1c104b45-6b07-41ee-8e78-d3793a9172a4"
    renditionCode: "rtmp:29.97:4096"
    rtmpDestinationUrl: "rtmps://example.com:443/rtmp/FB-1561648428024292-0-AbzMquS2JFKB6k1L"
    ){
        subscriptionId
        url
    }
}
```

### Requirements

#### Functional requirements
- Support live media delivery from producer to consumer.
- Support producer-initiated connections.
- _Support consumer-initiated connections?_
- Support exchange of connection details.

#### Delivery modes
- SRT and RTMP. 
- HLS and DASH. 
- TAMS.

#### Security requirements
- Support authenticated and authorised access.
- Support secure exchange or referencing of credentials.

#### Operational requirements
- Support resource provisioning and release.
- Avoid unnecessary use of producer and consumer infrastructure.

### Open Questions
- Push vs Pull and Caller/Listener. Are there use cases for a consumer to initiate an SRT or RTMP connection to a producer's stream? If required, should a consumer-controlled connection be included in the 2.0 specification or left to a later version? 
- How opinionated should the specification be about the orchestration of the producer and consumer? Should the subscription transaction happen just before the event starts, or could it happen in advance of the producer connecting to the consumer, with both parties scheduling the connection around the start and end times of the event?
- Identifiers.  The current Reuters implementation uses a `eventId` + `renditionCode` to uniquely identify a specific rendition instance.  When redundant pair renditions are introduced to the LPX schema, this pattern will no longer uniquely identify a rendition.  Should renditions have their own unique id, or should the identification use `eventId` + `renditionCode` + `redundantPairChoice`
- Different protocols have different connection parameters.  In the Reuters API, destination parameters are defined in a flat structure with RTMP and SRT parameters. Should LPX 2.0:
    - represent connection details as a nested object; and
    - define a schema fragment for each supported connection type?
- Should resilient feeds be handled in a single subscription, or in multiple consumer initiated subscriptions?
- The subscription scope above only describes the creation and connection of a stream. Should LPX be used to communicate end of transmissions or other stream lifecycle events



