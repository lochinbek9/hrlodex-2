import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { CandidateInterviewsController } from "./candidate-interviews.controller.js";
import { CandidateInterviewsService } from "./candidate-interviews.service.js";
import { InterviewsController } from "./interviews.controller.js";
import { InterviewsService } from "./interviews.service.js";

@Module({
  imports: [AuthModule],
  controllers: [InterviewsController, CandidateInterviewsController],
  providers: [InterviewsService, CandidateInterviewsService],
})
export class InterviewsModule {}
