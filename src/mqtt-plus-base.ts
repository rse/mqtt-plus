/*
**  MQTT+ -- MQTT Communication Patterns
**  Copyright (c) 2018-2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**
**  Permission is hereby granted, free of charge, to any person obtaining
**  a copy of this software and associated documentation files (the
**  "Software"), to deal in the Software without restriction, including
**  without limitation the rights to use, copy, modify, merge, publish,
**  distribute, sublicense, and/or sell copies of the Software, and to
**  permit persons to whom the Software is furnished to do so, subject to
**  the following conditions:
**
**  The above copyright notice and this permission notice shall be included
**  in all copies or substantial portions of the Software.
**
**  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
**  EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
**  MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
**  IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
**  CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
**  TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
**  SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
*/

/*  external requirements  */
import { type MqttClient,
    type OnMessageCallback,
    type IClientSubscribeOptions,
    type IClientPublishOptions,
    type IPublishPacket }               from "mqtt"
import { nanoid }                       from "nanoid"

/*  internal requirements  */
import type { APISchema, Registration } from "./mqtt-plus-api"
import type { Message }                 from "./mqtt-plus-msg"
import type { APIOptions }              from "./mqtt-plus-options"
import type { AuthOption }              from "./mqtt-plus-auth"
import { TraceTrait }                  from "./mqtt-plus-trace"
import { Spool, ensureError }           from "./mqtt-plus-error"
import { PLazy }                        from "./mqtt-plus-util"

/*  MQTTp Base class with shared infrastructure  */
export class BaseTrait<T extends APISchema = APISchema> extends TraceTrait<T> {
    private _mqtt:           MqttClient
    private _messageHandler: OnMessageCallback

    /*  lifecycle state  */
    protected destroyed = false

    /*  central message callback registries  */
    protected onRequest  = new Map<string, (message: any, topicName: string) => void | Promise<void>>()
    protected onResponse = new Map<string, (message: any, topicName: string) => void | Promise<void>>()

    /*  construct API class  */
    constructor (
        mqtt: MqttClient | null,
        options: Partial<APIOptions> = {}
    ) {
        super(options)

        /*  optionally provide a fake proxy for the MQTT client
            (mainly for using emit({ ..., dry: true }) to just make MQTT "last will")  */
        if (mqtt === null) {
            this.log("info", "establishing proxy MQTT client")
            mqtt = new Proxy<MqttClient>({} as MqttClient, {
                get (_target, prop, _receiver): any {
                    if (prop === "isFakeProxy")
                        return true
                    else if (typeof prop === "string" && [ "on", "off", "once" ].includes(prop))
                        return () => {}
                    else
                        return () => {
                            throw new Error(`Underlying MQTT operation "${String(prop)}" called ` +
                                "on a null MQTT client -- only MQTT+ \"emit({ ..., dry: true })\" " +
                                "is supported in this special operation mode")
                        }
                }
            })
        }

        /*  store MQTT client  */
        this._mqtt = mqtt

        /*  resolve the instance "id": if the user did not provide an
            explicit one, fetch the "clientId" from the underlying MQTT
            client, and only as a last resort fall back to a generated id
            (e.g. for the fake proxy MQTT client without a real clientId)  */
        if (this.options.id === "") {
            const clientId = (mqtt as any).isFakeProxy
                ? undefined
                : mqtt.options?.clientId
            this.options.id = (typeof clientId === "string" && clientId !== "")
                ? clientId
                : nanoid()
        }

        /*  hook into the MQTT message processing  */
        this.log("info", "hooking into MQTT client")
        this._messageHandler = (topic, message, packet) => {
            if (this.destroyed)
                return

            /*  convert message to codec-specific input format
                (NOTICE: MQTT.js uses Buffer in its handler signature only,
                but internally supports string or Buffer, while we are
                dealing with string or Uint8Array only)  */
            let input: Uint8Array | string
            if (this.options.codec === "json")
                input = message.toString()
            else if (this.options.codec === "cbor")
                input = Buffer.isBuffer(message)
                    ? new Uint8Array(message.buffer, message.byteOffset, message.byteLength)
                    : message
            else {
                this.error(new Error("invalid codec configured"))
                return
            }
            this._onMessage(topic, input, packet)
        }
        this._mqtt.on("message", this._messageHandler)
    }

    /*  destroy API class  */
    async destroy () {
        this.destroyed = true
        this.log("info", "un-hooking from MQTT client")
        this._mqtt.off("message", this._messageHandler)
        this.onRequest.clear()
        this.onResponse.clear()
    }

    /*  determine actual parameters of an overloaded registration method  */
    protected registrationParams<N extends string, C> (
        nameOrConfig: N | {
            name:      N,
            callback:  C,
            options?:  Partial<IClientSubscribeOptions>,
            share?:    string,
            auth?:     AuthOption
        },
        args:          any[]
    ): {
        name:          N,
        callback:      C,
        options:       Partial<IClientSubscribeOptions>,
        share:         string,
        auth:          AuthOption | undefined
    } {
        if (typeof nameOrConfig === "object" && nameOrConfig !== null && "name" in nameOrConfig) {
            /*  object-based API  */
            return {
                name:     nameOrConfig.name,
                callback: nameOrConfig.callback,
                options:  nameOrConfig.options ?? {},
                share:    nameOrConfig.share   ?? this.options.share,
                auth:     nameOrConfig.auth
            }
        }
        else {
            /*  positional API  */
            return {
                name:     nameOrConfig,
                callback: args[0],
                options:  {},
                share:    this.options.share,
                auth:     undefined
            }
        }
    }

    /*  create a registration for subsequent destruction  */
    protected makeRegistration (spool: Spool, kind: string, name: string): Registration {
        let destroyed = false
        return {
            destroy: async (): Promise<void> => {
                if (destroyed)
                    return
                destroyed = true
                await spool.unroll(false)?.catch((err: unknown) => {
                    const error = ensureError(err, `destroy: ${kind} "${name}" failed to cleanup`)
                    this.error(error)
                    throw error
                })
            }
        }
    }

    /*  subscribe to an MQTT topic (Promise-based)  */
    protected async subscribeTopic (topic: string, options: Partial<IClientSubscribeOptions> = {}): Promise<void> {
        this.log("info", `subscribing to MQTT topic "${topic}"`)
        return new Promise<void>((resolve, reject) => {
            this._mqtt.subscribe(topic, { qos: 2, ...options }, (err: Error | null, granted: any) => {
                if (err) {
                    this.error(err, `subscribing to MQTT topic "${topic}" failed`)
                    reject(err)
                }
                else if (Array.isArray(granted)
                    && granted.some((grant: any) => typeof grant?.qos === "number" && grant.qos >= 0x80)) {
                    /*  the broker rejected the subscription via SUBACK grant/reason code  */
                    const error = new Error(`broker rejected subscription to MQTT topic "${topic}" ` +
                        `(grant codes: ${granted.map((grant: any) => grant?.qos).join(", ")})`)
                    this.error(error, `subscribing to MQTT topic "${topic}" failed`)
                    reject(error)
                }
                else
                    resolve()
            })
        })
    }

    /*  unsubscribe from an MQTT topic (Promise-based)  */
    protected async unsubscribeTopic (topic: string): Promise<void> {
        this.log("info", `unsubscribing from MQTT topic "${topic}"`)
        return new Promise<void>((resolve, reject) => {
            this._mqtt.unsubscribe(topic, (err?: Error, _packet?: any) => {
                if (err) {
                    this.error(err, `unsubscribing from MQTT topic "${topic}" failed`)
                    reject(err)
                }
                else
                    resolve()
            })
        })
    }

    /*  publish to an MQTT topic (Promise-based)  */
    protected async publishToTopic (
        topic:   string,
        message: string | Uint8Array,
        options: IClientPublishOptions = {}
    ) {
        /*  log publish operation  */
        if (typeof message === "string")
            this.log("info", `publishing to MQTT topic "${topic}" (type: string, length: ${message.length} chars)`)
        else
            this.log("info", `publishing to MQTT topic "${topic}" (type: buffer, length: ${message.byteLength} bytes)`)

        /*  provide decoded message on demand  */
        const messageOnDemand = new PLazy<Message>((resolve, reject) => {
            let parsed: Message
            try {
                const payload = this.codec.decode(message)
                parsed = this.msg.parse(payload)
            }
            catch (err: unknown) {
                return reject(err)
            }
            resolve(parsed)
        })
        this.log("debug", `publishing to MQTT topic "${topic}"`, { message: messageOnDemand })

        /*  forward operation to underlying MQTT facility  */
        return new Promise<void>((resolve, reject) => {
            /*  NOTICE: MQTT.js is dealing with string or Buffer only  */
            const messageData = typeof message === "string"
                ? message
                : Buffer.from(message.buffer, message.byteOffset, message.byteLength)
            this._mqtt.publish(topic, messageData, options, (err?: Error) => {
                if (err) {
                    this.error(err, `publishing to MQTT topic "${topic}" failed`)
                    reject(err)
                }
                else
                    resolve()
            })
        })
    }

    /*  handle incoming MQTT message  */
    private _onMessage (topic: string, data: string | Uint8Array, _packet: IPublishPacket): void {
        if (this.destroyed)
            return

        /*  parse MQTT topic  */
        let topicMatch
        try {
            topicMatch = this.options.topicMatch(topic)
        }
        catch (err: unknown) {
            this.error(ensureError(err, "failed to match MQTT topic"))
            return
        }
        if (topicMatch === null)
            return

        /*  parse MQTT data into payload object  */
        if (typeof data === "string")
            this.log("info", `received from MQTT topic "${topic}" (type: string, length: ${data.length} chars)`)
        else
            this.log("info", `received from MQTT topic "${topic}" (type: buffer, length: ${data.byteLength} bytes)`)
        let payload: any
        try {
            payload = this.codec.decode(data)
        }
        catch (err: unknown) {
            this.error(ensureError(err, "failed to parse message into object"))
            return
        }

        /*  parse payload object into typed MQTT+ message  */
        let message: Message
        try {
            message = this.msg.parse(payload)
        }
        catch (err: unknown) {
            this.error(ensureError(err, "failed to parse object into typed message object"))
            return
        }
        this.log("debug", `received from MQTT topic "${topic}"`, { message })

        /*  drop message on receiver mismatch on direct topics, as it is
            addressed to a foreign peer and hence must not be processed here  */
        if (topicMatch.peerId !== undefined
            && message.receiver !== undefined
            && message.receiver !== topicMatch.peerId) {
            this.log("warning", `receiver mismatch -- dropped message from direct topic "${topic}"` +
                ` (expected "${topicMatch.peerId}", got "${message.receiver}")`)
            return
        }

        /*  dispatch MQTT+ message  */
        if (this.msg.isRequest(message)) {
            /*  dispatch request message  */
            const handler = this.onRequest.get(`${message.type}:${message.name}`)
            if (handler !== undefined) {
                Promise.resolve().then(() => {
                    if (this.destroyed)
                        return
                    return handler(message, topicMatch.name)
                }).catch((err: unknown) => {
                    this.error(ensureError(err,
                        `dispatching request message from MQTT topic "${topic}" ` +
                        `(type: ${message.type}, id: ${message.id}, name: ${message.name}) failed`))
                })
            }
        }
        else if (this.msg.isResponse(message)) {
            /*  dispatch response message  */
            const handler = this.onResponse.get(`${message.type}:${message.id}`)
            if (handler !== undefined) {
                Promise.resolve().then(() => {
                    if (this.destroyed)
                        return
                    return handler(message, topicMatch.name)
                }).catch((err: unknown) => {
                    this.error(ensureError(err,
                        `dispatching response message from MQTT topic "${topic}" ` +
                        `(type: ${message.type}, id: ${message.id}, name: ${message.name}) failed`))
                })
            }
        }
    }
}
