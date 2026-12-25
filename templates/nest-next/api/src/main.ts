import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { RequestsController } from './requests.controller.js';

@Module({ controllers: [AuthController, RequestsController] })
class AppModule {}

const app = await NestFactory.create(AppModule);
// Only the web server talks to this. Do not open the port to the internet.
await app.listen(Number(process.env.API_PORT ?? 4000), '127.0.0.1');
